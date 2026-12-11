/**
 * Single Bun.serve listener:
 * - `/socket.io/*` is handed to the Socket.IO engine (`src/realtime/`), so the
 *   legacy client bundle (`public/pertandingan/socket.io.min.js`) keeps working
 *   on the same origin (plan D3),
 * - everything else goes through Elysia (`src/app.ts`), which serves static
 *   assets first and then the server-side slice of the frozen route table (page
 *   GETs belong to the React SPA).
 *
 * The realtime module is imported defensively: it is owned by another agent and
 * may still be in flight, and a broken/missing realtime module must not stop the
 * HTTP app from booting in development. When present (final state) it is always
 * used.
 *
 * `startServer({port})` is exported for tests (port 0 -> ephemeral); the boot
 * log and SIGINT/SIGTERM handling only run when this file is the entry point.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { config } from './config'
import { db, openDb } from './db/client'
import { runMigrations } from './db/migrate'
import { app, handle, loadHandlers } from './app'
import { WEB_DIST } from './web-serve'

/** Minimal structural interface from the realtime task (createRealtime()). */
export interface RealtimeEngine {
  io?: { close?: () => unknown }
  handler: {
    fetch(request: Request, server: unknown): Response | Promise<Response>
    websocket?: unknown
    /** Engine.IO keep-alive (legacy ping interval is 25s, so > 25s required). */
    idleTimeout?: number
    /** The engine's own handshake payload limit (informational; see Bun.serve). */
    maxRequestBodySize?: number
  }
}

export interface StartServerOptions {
  port?: number
  hostname?: string
  /** Tests/dev can disable the Socket.IO engine (default: enabled). */
  realtime?: boolean
}

export interface StartedServer {
  server: Bun.Server<unknown>
  app: typeof app
  realtime: RealtimeEngine | null
  stop: () => Promise<void>
}

/**
 * Import the realtime engine if it exists. The specifier is computed so a
 * missing `src/realtime/index.ts` (parallel work in flight) is a runtime catch,
 * not a compile-time failure.
 */
export async function loadRealtimeEngine(): Promise<RealtimeEngine | null> {
  try {
    const modulePath = new URL('./realtime/index.ts', import.meta.url).href
    const realtimeModule = (await import(modulePath)) as {
      createRealtime?: (options?: Record<string, unknown>) => RealtimeEngine
    }

    if (typeof realtimeModule.createRealtime !== 'function') {
      console.warn('[realtime] createRealtime() not exported; starting without realtime')
      return null
    }

    return realtimeModule.createRealtime({})
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[realtime] unavailable, starting without realtime: ${message}`)
    return null
  }
}

const SOCKET_PATH = '/socket.io'

function isSocketRequest(request: Request): boolean {
  const pathname = new URL(request.url).pathname
  return pathname === SOCKET_PATH || pathname.startsWith(`${SOCKET_PATH}/`)
}

/**
 * Start the app. Awaits handler discovery so the first request already sees every
 * controller module that exists on disk.
 */
export async function startServer(options: StartServerOptions = {}): Promise<StartedServer> {
  // A new build must never serve against a DB missing a column (realtime v2
  // needs `version` + `match_timer`). Drizzle migrations are additive and
  // idempotent, so applying them at boot is safe for bare runs and containers.
  openDb()
  runMigrations(db())

  await loadHandlers()

  const realtime = options.realtime === false ? null : await loadRealtimeEngine()
  const websocket = realtime?.handler.websocket as never

  const server = Bun.serve({
    port: options.port ?? config.port,
    hostname: options.hostname ?? config.host,
    // 20 MB is the legacy body-parser limit and is required by tournament logo
    // uploads, so it wins over the Socket.IO engine's smaller handshake limit;
    // the engine still validates its own frames. `idleTimeout` does not affect
    // request bodies, so the engine's socket keep-alive value is applied.
    maxRequestBodySize: config.limits.bodyMaxBytes,
    ...(typeof realtime?.handler.idleTimeout === 'number'
      ? { idleTimeout: realtime.handler.idleTimeout }
      : {}),
    fetch(request, bunServer) {
      if (isSocketRequest(request)) {
        if (!realtime) {
          return new Response('Socket.IO is not available', {
            status: 501,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          })
        }
        return realtime.handler.fetch(request, bunServer)
      }

      return handle(request)
    },
    ...(websocket === undefined ? {} : { websocket }),
  })

  const hostname = server.hostname ?? options.hostname ?? config.host
  console.log(`DigiSilat (Bun) listening on http://${hostname}:${server.port}`)

  // Boot diagnostics: makes a stale process / missing build obvious immediately.
  const distReady = existsSync(join(WEB_DIST, 'index.html'))
  const reactPages = process.env.REACT_PAGES
  const reactPagesLabel =
    reactPages === undefined ? 'all page patterns (default)' : reactPages.trim() === '' ? 'none (kill switch)' : reactPages
  console.log(`[api] /api/v2 mounted (csrf + screens)`)
  console.log(
    `[web] SPA dist ${distReady ? 'ready' : `MISSING — run: bun run web:build (${WEB_DIST})`}`,
  )
  console.log(`[web] React pages: ${reactPagesLabel}`)

  let stopped = false
  const stop = async (): Promise<void> => {
    if (stopped) return
    stopped = true
    try {
      realtime?.io?.close?.()
    } catch (error) {
      console.warn('[realtime] error while closing engine', error)
    }
    await server.stop(true)
  }

  return { server, app, realtime, stop }
}

if (import.meta.main) {
  const started = await startServer()
  let shuttingDown = false
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`[server] ${signal} received, shutting down`)
    try {
      await started.stop()
    } finally {
      process.exit(0)
    }
  }

  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
}
