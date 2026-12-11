/**
 * `usePertandinganSocket` — the single socket.io-client wrapper for the tanding
 * live screens (spec §2.3).
 *
 * Parity notes:
 * - handshake query is `{ type, name, pertandinganId }` (`globals.js:133-138`);
 *   only `type` + `pertandinganId` are read by the server, `name` is a label;
 * - the room is server-side (`<type>-<pid>`), so nothing room-related is sent;
 * - the global `refresh` event is `window.location.reload()` in legacy
 *   (`globals.js:129-131`). A hard reload is parity-safe and re-resolves the
 *   arena's running match, so it is the default here as well; screens may pass
 *   `onRefresh` to refetch instead;
 * - the socket reconnects with socket.io defaults (∞ retries, 1s delay) and the
 *   `connect` hook re-emits the read event, exactly like the legacy modules did.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import type {
  PertandinganId,
  PertandinganType,
  TandingClientEvents,
  TandingServerEvents,
} from '@shared/live'

export type LiveSocket = Socket<TandingServerEvents, TandingClientEvents>

/** Handler map for the S→C events a screen cares about. */
export type TandingHandlers = Partial<{
  [E in keyof TandingServerEvents]: (...args: Parameters<TandingServerEvents[E]>) => void
}>

export interface UsePertandinganSocketOptions {
  /** Room prefix: `'tanding'` for every screen in this workstream. */
  type: PertandinganType
  /** Hidden `pertandingan_id` of the running match; `null` disables the hook. */
  pertandinganId: PertandinganId | null | undefined
  /** Informational handshake name (`"Tanding Dewan"`, `"gelanggang"`, …). */
  name: string
  /** Print mode disables the socket so Chromium sees an idle page. */
  enabled?: boolean
  /** Called on every (re)connect — legacy re-emits `get-data-pertandingan`. */
  onConnect?: (socket: LiveSocket) => void
  /** S→C handlers, registered once and always forwarding to the latest props. */
  handlers?: TandingHandlers
  /** `refresh` override; defaults to a hard reload (legacy parity). */
  onRefresh?: () => void
}

export interface UsePertandinganSocketResult {
  socket: LiveSocket | null
  connected: boolean
  /** Typed emit bound to the current socket (no-op while disconnected). */
  emit: <E extends keyof TandingClientEvents>(
    event: E,
    ...args: Parameters<TandingClientEvents[E]>
  ) => void
}

export function usePertandinganSocket(
  options: UsePertandinganSocketOptions,
): UsePertandinganSocketResult {
  const { type, pertandinganId, name, enabled = true } = options

  const socketRef = useRef<LiveSocket | null>(null)
  const [connected, setConnected] = useState(false)

  // Latest callbacks without re-creating the connection on every render.
  const latestRef = useRef(options)
  latestRef.current = options

  const socketKey =
    pertandinganId === null || pertandinganId === undefined
      ? null
      : `${type}:${String(pertandinganId)}:${name}`

  useEffect(() => {
    if (!enabled || socketKey === null) return

    const socket = io({
      query: {
        type,
        name,
        pertandinganId: String(pertandinganId),
      },
    }) as LiveSocket

    socketRef.current = socket
    const handleConnect = () => {
      setConnected(true)
      latestRef.current.onConnect?.(socket)
    }
    const handleDisconnect = () => setConnected(false)

    socket.on('connect', handleConnect)
    socket.on('disconnect', handleDisconnect)

    // Register the screen handlers once; the wrappers read the latest props.
    const handlers = latestRef.current.handlers ?? {}
    const registered = Object.keys(handlers) as (keyof TandingServerEvents)[]
    for (const event of registered) {
      if (event === 'refresh') continue
      socket.on(event, ((...args: unknown[]) => {
        const current = latestRef.current.handlers?.[event] as
          | ((...inner: unknown[]) => void)
          | undefined
        current?.(...args)
      }) as never)
    }

    socket.on('refresh', () => {
      const current = latestRef.current.onRefresh
      if (current) current()
      else window.location.reload()
    })

    return () => {
      socket.off('connect', handleConnect)
      socket.off('disconnect', handleDisconnect)
      socket.removeAllListeners()
      socket.disconnect()
      socketRef.current = null
      setConnected(false)
    }
    // `socketKey` encodes type/pid/name; options callbacks must not reconnect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, socketKey])

  const emit = useCallback<UsePertandinganSocketResult['emit']>((event, ...args) => {
    const socket = socketRef.current
    if (!socket) return
    ;(socket.emit as (name: string, ...payload: unknown[]) => void)(event, ...args)
  }, [])

  return { socket: socketRef.current, connected, emit }
}
