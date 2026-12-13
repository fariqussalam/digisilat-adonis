/**
 * Realtime v2 socket — one typed `/live` connection with reconnect hygiene.
 *
 * Responsibilities:
 * - `io('/live', { auth: { token } })` (the token is minted by `./token`);
 * - register the S→C listeners once and forward them to the caller's handlers;
 * - emit `sync` on every (re)connect so a reloaded/reconnected screen catches
 *   up from the server-authoritative state;
 * - refresh the handshake token when a connect attempt is rejected (expired
 *   token), so socket.io's own reconnection loop recovers without a reload;
 * - expose the mutation emit as a small typed method the outbox can wrap.
 *
 * The hook owns React state; this module owns the socket only.
 */
import { io, type Socket } from 'socket.io-client'
import {
  LIVE_NAMESPACE,
  type LiveAck,
  type LiveClientToServerEvents,
  type LiveErrorCode,
  type LiveHandshakeAuth,
  type LivePresence,
  type LiveServerToClientEvents,
  type LiveState,
  type LiveSyncPayload,
  type LiveTimer,
} from '@shared/realtime'

/** Fully typed v2 client socket (`ServerToClient` first, like socket.io-client). */
export type LiveClientSocket = Socket<LiveServerToClientEvents, LiveClientToServerEvents>

/** Mutation events only; `sync` has its own method. */
export type LiveMutationEvent = Exclude<keyof LiveClientToServerEvents, 'sync'>

/** Payload type for one mutation event. */
export type LiveMutationPayload<E extends LiveMutationEvent> = Parameters<
  LiveClientToServerEvents[E]
>[0]

/** Injectable `io` (tests pass a fake; production uses the default below). */
export type LiveIoFactory = (
  namespace: string,
  options: { auth: LiveHandshakeAuth; autoConnect: boolean },
) => LiveClientSocket

export interface LiveSocketHandlers {
  onState?: (state: LiveState) => void
  onTimerState?: (timer: LiveTimer & { matchId: number }) => void
  onPresence?: (presence: LivePresence) => void
  onError?: (error: { code: LiveErrorCode; message: string; eventId?: string }) => void
  onServerShutdown?: () => void
  /** Fired on the first connect and on every reconnect. */
  onConnect?: () => void
  onDisconnect?: (reason: string) => void
  onConnectError?: (message: string) => void
}

export interface CreateLiveSocketOptions {
  /** Handshake token for this connection. */
  token: string
  /** The match whose room the socket joins (used by `sync`). */
  matchId: number
  handlers?: LiveSocketHandlers
  /**
   * Mint a fresh token for the next reconnect handshake. Called at most once
   * per failed connect attempt.
   */
  refreshToken?: () => Promise<string>
  /** Emit `sync` on every (re)connect. Default: `true`. */
  syncOnConnect?: boolean
  /** Version supplied as `sync.sinceVersion` after a reconnect. */
  sinceVersion?: () => number | undefined
  /** Start connecting immediately. Default: `true`. */
  autoConnect?: boolean
  ioFactory?: LiveIoFactory
}

export interface LiveSocketController {
  socket: LiveClientSocket
  /** Typed mutation emit; the outbox supplies payload + ack. */
  send: <E extends LiveMutationEvent>(
    event: E,
    payload: LiveMutationPayload<E>,
    ack: (result: LiveAck) => void,
  ) => void
  /** Request a full state frame (optionally since a version). */
  sync: (sinceVersion?: number) => void
  /** Replace the handshake token for future reconnect attempts. */
  setToken: (token: string) => void
  isConnected: () => boolean
  disconnect: () => void
}

const defaultIoFactory: LiveIoFactory = (namespace, options) =>
  io(namespace, options) as unknown as LiveClientSocket

/**
 * Create and (by default) connect the `/live` socket. All listeners are wired
 * before the connection opens, so no first frame can be missed.
 */
export function createLiveSocket(options: CreateLiveSocketOptions): LiveSocketController {
  const handlers = options.handlers ?? {}
  const factory = options.ioFactory ?? defaultIoFactory
  // Typed event payloads are objects; the dynamic emit below needs a loose
  // signature because `event` is a union (TypeScript cannot correlate it).
  const emitLoose = (name: string, ...args: unknown[]): void => {
    ;(socket.emit as unknown as (event: string, ...payload: unknown[]) => void)(name, ...args)
  }

  const socket = factory(LIVE_NAMESPACE, {
    auth: { token: options.token },
    autoConnect: false,
  })

  let refreshing = false

  const sync = (sinceVersion?: number): void => {
    const payload: LiveSyncPayload =
      sinceVersion === undefined
        ? { matchId: options.matchId }
        : { matchId: options.matchId, sinceVersion }
    socket.emit('sync', payload, (result: LiveAck) => {
      if (!result.ok) {
        handlers.onError?.({ code: result.code, message: result.message })
        return
      }
      if (result.state) handlers.onState?.(result.state)
    })
  }

  const handleState = (state: LiveState): void => handlers.onState?.(state)
  const handleTimerState = (timer: LiveTimer & { matchId: number }): void =>
    handlers.onTimerState?.(timer)
  const handlePresence = (presence: LivePresence): void => handlers.onPresence?.(presence)
  const handleError = (error: {
    code: LiveErrorCode
    message: string
    eventId?: string
  }): void => handlers.onError?.(error)
  const handleShutdown = (): void => handlers.onServerShutdown?.()

  const refreshAuth = (): void => {
    if (refreshing || options.refreshToken === undefined) return
    refreshing = true
    void options
      .refreshToken()
      .then((token) => {
        socket.auth = { token }
      })
      .catch(() => {
        // Surfaced by `connect_error`; socket.io keeps retrying.
      })
      .finally(() => {
        refreshing = false
      })
  }

  const handleConnect = (): void => {
    // The hook resumes the outbox first so pending mutations replay before the
    // sync ack paints a (possibly older) frame.
    handlers.onConnect?.()
    if (options.syncOnConnect !== false) sync(options.sinceVersion?.())
  }
  const handleDisconnect = (reason: string): void => handlers.onDisconnect?.(reason)
  const handleConnectError = (error: Error): void => {
    handlers.onConnectError?.(error.message)
    refreshAuth()
  }
  const handleReconnectAttempt = (): void => refreshAuth()

  socket.on('state', handleState)
  socket.on('timer:state', handleTimerState)
  socket.on('presence', handlePresence)
  socket.on('error', handleError)
  socket.on('server:shutdown', handleShutdown)
  socket.on('connect', handleConnect)
  socket.on('disconnect', handleDisconnect)
  socket.on('connect_error', handleConnectError)
  socket.io.on('reconnect_attempt', handleReconnectAttempt)

  if (options.autoConnect !== false) socket.connect()

  return {
    socket,
    send: (event, payload, ack) => emitLoose(event, payload, ack),
    sync,
    setToken: (token) => {
      socket.auth = { token }
    },
    isConnected: () => socket.connected,
    disconnect: () => {
      socket.off('state', handleState)
      socket.off('timer:state', handleTimerState)
      socket.off('presence', handlePresence)
      socket.off('error', handleError)
      socket.off('server:shutdown', handleShutdown)
      socket.off('connect', handleConnect)
      socket.off('disconnect', handleDisconnect)
      socket.off('connect_error', handleConnectError)
      socket.io.off('reconnect_attempt', handleReconnectAttempt)
      socket.disconnect()
    },
  }
}
