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

export type LiveClientSocket = Socket<LiveServerToClientEvents, LiveClientToServerEvents>

type LiveMutationEvent = Exclude<keyof LiveClientToServerEvents, 'sync'>

type LiveMutationPayload<E extends LiveMutationEvent> = Parameters<
  LiveClientToServerEvents[E]
>[0]

type LiveIoFactory = (
  namespace: string,
  options: { auth: LiveHandshakeAuth; autoConnect: boolean },
) => LiveClientSocket

interface LiveSocketHandlers {
  onState?: (state: LiveState) => void
  onTimerState?: (timer: LiveTimer & { matchId: number }) => void
  onPresence?: (presence: LivePresence) => void
  onError?: (error: { code: LiveErrorCode; message: string; eventId?: string }) => void
  onServerShutdown?: () => void
  onConnect?: () => void
  onDisconnect?: (reason: string) => void
  onConnectError?: (message: string) => void
}

interface CreateLiveSocketOptions {
  token: string
  matchId: number
  handlers?: LiveSocketHandlers
  refreshToken?: () => Promise<string>
  syncOnConnect?: boolean
  sinceVersion?: () => number | undefined
  autoConnect?: boolean
  ioFactory?: LiveIoFactory
}

export interface LiveSocketController {
  socket: LiveClientSocket
  send: <E extends LiveMutationEvent>(
    event: E,
    payload: LiveMutationPayload<E>,
    ack: (result: LiveAck) => void,
  ) => void
  sync: (sinceVersion?: number) => void
  setToken: (token: string) => void
  isConnected: () => boolean
  disconnect: () => void
}

const defaultIoFactory: LiveIoFactory = (namespace, options) =>
  io(namespace, options) as unknown as LiveClientSocket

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
