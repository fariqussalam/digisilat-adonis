import { createOutputsModule, isOutputPath } from './modules/outputs'
/** Native Bun entry point. Typed API, React and Socket.IO share one listener. */
import { config } from './config'
import { db, openDb } from './db/client'
import { runMigrations } from './db/migrate'
import { basicAuthAllows, basicAuthChallenge } from './http/basic-auth'
import { finalizeResponse, internalServerErrorResponse, notFoundResponse } from './http/response'
import { createApiModule } from './modules/api'
import { createRealtime } from './realtime'
import { buildStyles } from './static'
import webApp from '../web/index.html'

export interface StartNativeOptions {
  port?: number
  hostname?: string
  realtime?: boolean
}

/** Open the configured database and apply pending migrations before listening. */
export async function startNative(options: StartNativeOptions = {}) {
  openDb()
  runMigrations(db())
  const styles = await buildStyles()
  const api = createApiModule()
  const outputs = createOutputsModule()
  const realtime = options.realtime === false ? null : createRealtime()

  const server = Bun.serve({
    port: options.port ?? config.port,
    hostname: options.hostname ?? config.host,
    maxRequestBodySize: config.limits.bodyMaxBytes,
    // React pages: Bun bundles web/index.html on demand. Hot reload stays off: Bun's HMR
    // runtime breaks on a circular import inside TanStack Router (replaceRouteChunk).
    routes: { '/': webApp, '/turnamen': webApp, '/turnamen/*': webApp },
    development: config.env === 'development' ? { hmr: false } : false,
    ...(realtime ? { idleTimeout: realtime.handler.idleTimeout, websocket: realtime.handler.websocket } : {}),
    async fetch(request, bunServer) {
      if (!basicAuthAllows(request)) return basicAuthChallenge()
      const path = new URL(request.url).pathname
      if (path === '/socket.io' || path.startsWith('/socket.io/')) {
        if (!realtime) return new Response('Socket.IO is not available', { status: 501 })
        return realtime.handler.fetch(request, bunServer)
      }

      try {
        // API paths are always handled by Elysia, including unknown paths. They
        // must never fall through to a static file or the React shell.
        if (path === '/api' || path.startsWith('/api/')) {
          return finalizeResponse(await api.fetch(request))
        }
        if (isOutputPath(path)) return finalizeResponse(await outputs.fetch(request))
        const asset = styles.get(path)
        if (asset) return new Response(asset, { headers: { 'Content-Type': 'text/css' } })
        return finalizeResponse(notFoundResponse())
      } catch (error) {
        console.error('[native] request failed', error)
        return finalizeResponse(internalServerErrorResponse())
      }
    },
  })

  let stopped = false
  return {
    server,
    realtime,
    async stop() {
      if (stopped) return
      stopped = true
      realtime?.shutdown()
      realtime?.io.close()
      await server.stop(true)
    },
  }
}

if (import.meta.main) {
  const started = await startNative()
  console.log(`DigiSilat listening on http://${started.server.hostname}:${started.server.port}`)
  let stopping = false
  const shutdown = async () => {
    if (stopping) return
    stopping = true
    await started.stop()
  }
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}
