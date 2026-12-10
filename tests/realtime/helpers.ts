/**
 * Shared helpers for the realtime transport tests.
 *
 * The tests boot a plain `Bun.serve` on an ephemeral port and route only
 * `/socket.io/` to the realtime handler — exactly the shape `src/server.ts`
 * uses (see the verified pattern in docs/REWRITE_PLAN.md §0). The client is
 * `socket.io-client@4.1.3`, the same major/protocol as the frozen production
 * bundle (`public/pertandingan/socket.io.min.js`, v4.1.2).
 */
import {
  io as createClient,
  type ManagerOptions,
  type Socket as ClientSocket,
  type SocketOptions,
} from 'socket.io-client'
import { createRealtime, type Realtime } from '../../src/realtime/index'

export type { ClientSocket }

export interface RunningRealtime {
  realtime: Realtime
  server: Bun.Server<any>
  url: string
  close(): void
}

/** Boot the realtime layer on an OS-assigned port, mirroring src/server.ts. */
export function bootRealtime(): RunningRealtime {
  const realtime = createRealtime()
  const server = Bun.serve({
    port: 0,
    fetch(req, bunServer) {
      const url = new URL(req.url)
      if (url.pathname === '/socket.io/') return realtime.handler.fetch(req, bunServer)
      return new Response('not found', { status: 404 })
    },
    websocket: realtime.handler.websocket,
    idleTimeout: realtime.handler.idleTimeout,
    maxRequestBodySize: realtime.handler.maxRequestBodySize,
  })

  return {
    realtime,
    server,
    url: `http://127.0.0.1:${server.port}`,
    close() {
      server.stop(true)
    },
  }
}

export interface ConnectQuery {
  type?: string
  pertandinganId?: string | number
  name?: string
  [key: string]: string | number | undefined
}

/**
 * Connect a socket.io 4.1.3 client and resolve once the namespace is connected.
 * Defaults mirror the legacy factory (`globals.js:134`): same origin, query only,
 * polling then websocket. Tests override the transport explicitly where they
 * exercise the upgrade path.
 */
export function connect(
  url: string,
  query: ConnectQuery,
  options: Partial<ManagerOptions & SocketOptions> = {},
): Promise<ClientSocket> {
  const socket = createClient(url, {
    query,
    reconnection: false,
    forceNew: true,
    timeout: 5000,
    transports: ['websocket'],
    ...options,
  })

  return new Promise<ClientSocket>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close()
      reject(new Error(`connect timed out: ${url}`))
    }, 5000)

    socket.once('connect', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('connect_error', (error: unknown) => {
      clearTimeout(timer)
      socket.close()
      reject(error)
    })
  })
}

/** Resolve with the first payload of `event` (`null` for a payload-less emit). */
export function once<T = unknown>(
  socket: ClientSocket,
  event: string,
  timeoutMs = 3000,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const handler = (...args: unknown[]) => {
      clearTimeout(timer)
      const value = args.length === 0 ? null : args.length === 1 ? args[0] : args
      resolve(value as T)
    }
    const timer = setTimeout(() => {
      socket.off(event, handler)
      reject(new Error(`timed out waiting for '${event}'`))
    }, timeoutMs)
    socket.once(event, handler)
  })
}

/** Assert that no `event` arrives within `ms`; throws otherwise. */
export async function expectNoEvent(
  socket: ClientSocket,
  event: string,
  ms = 200,
): Promise<void> {
  let received = false
  const handler = () => {
    received = true
  }
  socket.on(event, handler)
  try {
    await delay(ms)
  } finally {
    socket.off(event, handler)
  }
  if (received) throw new Error(`unexpected '${event}' event`)
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Wait until the server has the socket in `room` (join is synchronous, but be safe). */
export async function waitForRoom(
  realtime: Realtime,
  room: string,
  socketId: string,
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (realtime.io.sockets.adapter.rooms.get(room)?.has(socketId)) return
    await delay(10)
  }
  throw new Error(`socket ${socketId} never joined room '${room}'`)
}
