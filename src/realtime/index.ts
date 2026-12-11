/**
 * Realtime transport bootstrap — Socket.IO 4.8 on Bun via
 * `@socket.io/bun-engine` (rewrite plan D3).
 *
 * Verified pattern (lead spike, docs/REWRITE_PLAN.md §0):
 *
 * ```ts
 * const io = new Server()
 * const engine = new Engine({ path: '/socket.io/' })
 * io.bind(engine)
 * const { fetch, websocket } = engine.handler()
 * ```
 *
 * `src/server.ts` (owned by the foundation agent) is responsible for routing
 * `/socket.io/` requests to `handler.fetch` and passing `handler.websocket` to
 * `Bun.serve`. The engine's own `fetch` already returns 404 for any other path,
 * so a misrouted request cannot accidentally be treated as a handshake.
 *
 * Protocol compatibility: the production client bundle is socket.io **4.1.2**
 * (protocol v5 / EIO=4). Both sides therefore run the defaults — no
 * `allowEIO3`, no per-message deflate, no custom parser, no CORS config (legacy
 * had none either; same-origin only).
 *
 * Connection semantics are byte-compatible with `legacy/start/socket.js:10-15`:
 * read `handshake.query.type`/`pertandinganId`, build
 * `room = `${type}-${pertandinganId}``, join it, remember it on `socket.data`.
 * Missing/repeated query keys keep the legacy oddities (`undefined-undefined`
 * junk room, first value for repeated keys) because no live page depends on them
 * and the audit (§1.1) documents them as preserved quirks.
 */
import { Server as Engine } from '@socket.io/bun-engine'
import { Server } from 'socket.io'
import type { Db } from '../db/client'
import type {
  ClientToServerEvents,
  InterServerEvents,
  RealtimeServer,
  RealtimeSocket,
  ServerToClientEvents,
  SocketData,
} from './contract'
import { registerSocketHandlers } from './handlers'
import { registerLiveNamespace, type LiveV2Options } from './v2/index'

export interface CreateRealtimeOptions {
  /**
   * Engine.IO path. Must match the client path; the frozen legacy bundle uses
   * the socket.io default `/socket.io/` (audit 05 §5).
   */
  path?: string
  /**
   * Database handle for the v2 `/live` namespace. Leave unset in production (the
   * shared app connection is used); tests pass a disposable seeded DB.
   */
  database?: Db
  /**
   * Realtime v2 protocol overrides (rate limits, dedupe TTL, clock). Tests use
   * these to exercise `RATE_LIMITED` without firing 40 events; production keeps
   * the shared defaults from `shared/live-v2.ts`.
   */
  live?: LiveV2Options
}

/**
 * The pair `src/server.ts` plugs into `Bun.serve`.
 *
 * `fetch` is typed loosely so it can be handed Bun's `Server` instance directly;
 * `websocket` is Bun's websocket handler object. `idleTimeout` /
 * `maxRequestBodySize` are the engine's own values (idle timeout covers the
 * 25 s socket.io ping interval, max payload 1 MB); spreading this object into
 * `Bun.serve` keeps the legacy transport behaviour intact.
 */
export interface RealtimeHandler {
  fetch(req: Request, server: any): Promise<Response> | Response
  websocket: any
  idleTimeout: number
  maxRequestBodySize: number
}

export interface Realtime {
  /** Socket.IO server (untyped facade; handlers use the typed instance internally). */
  io: Server
  handler: RealtimeHandler
  /**
   * Planned-shutdown notification for `/live` clients (`server:shutdown`). The
   * process owner calls it before stopping the Bun server; it does not close
   * sockets itself.
   */
  shutdown(): void
}

/** Normalise a legacy handshake query value (`string | string[] | undefined`). */
function queryValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? 'undefined'
  return value ?? 'undefined'
}

/**
 * Create the Socket.IO server + Bun engine, bind them, register the connection
 * handler and return the `Bun.serve` handler pair.
 *
 * Safe to call once per Bun server; tests call it per ephemeral port.
 */
export function createRealtime(opts: CreateRealtimeOptions = {}): Realtime {
  const io = new Server<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
  >()

  const engine = new Engine({ path: opts.path ?? '/socket.io/' })
  io.bind(engine)

  // v2 lives in its own namespace, so the v1 connection handler below (and its
  // `<type>-<id>` rooms) is untouched; a v1 client never reaches `/live`.
  const liveV2 = registerLiveNamespace(io, {
    ...opts.live,
    database: opts.live?.database ?? opts.database,
  })

  io.on('connection', (socket: RealtimeSocket) => {
    const query = socket.handshake.query
    const type = queryValue(query.type)
    const pertandinganId = queryValue(query.pertandinganId)

    // Legacy room template, verbatim (`legacy/start/socket.js:12`).
    const room = `${type}-${pertandinganId}`
    socket.data.room = room
    socket.data.type = type
    socket.data.pertandinganId = pertandinganId
    socket.join(room)

    // The empty disconnect handler exists for parity; socket.io drops room
    // membership automatically (`legacy/start/socket.js:14`).
    socket.on('disconnect', () => {})

    registerSocketHandlers(io, socket)
  })

  const handler = engine.handler()

  return {
    // The public facade stays the plain socket.io `Server` type; the typed
    // instance is used internally for compile-time checked emits.
    io: io as unknown as Server,
    handler: {
      fetch: (req, server) => handler.fetch(req, server),
      websocket: handler.websocket,
      idleTimeout: handler.idleTimeout,
      maxRequestBodySize: handler.maxRequestBodySize,
    },
    shutdown() {
      liveV2.shutdown()
    },
  }
}

// Re-export the frozen contract and the P4/P5 service seam from the realtime
// entry point so consumers only need `src/realtime/index.ts`.
export type * from './contract'
export {
  CLIENT_TO_SERVER_EVENTS,
  DEAD_CLIENT_TO_SERVER_EVENTS,
  isRoomType,
  parseRoomName,
  ROOM_TYPES,
  roomName,
  SERVER_TO_CLIENT_EVENTS,
} from './contract'
export type * from './handlers'
export {
  broadcastRefresh,
  clampRonde,
  getRealtimeServices,
  registerRealtimeServices,
  registerSocketHandlers,
  resetRealtimeServices,
} from './handlers'

// Realtime v2 protocol surface (token minting/verification and namespace
// registration). `createRealtime()` already wires the namespace; these exports
// exist for the token route and diagnostics.
export type { LiveNamespaceHandle, LiveV2Options } from './v2/index'
export { broadcastMatchState, registerLiveNamespace } from './v2/index'
export {
  mintLiveToken,
  verifyLiveToken,
  type MintedLiveToken,
  type MintLiveTokenInput,
} from './v2/token'
