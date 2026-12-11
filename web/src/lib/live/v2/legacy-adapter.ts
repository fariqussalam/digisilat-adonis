/**
 * Legacy socket adapter — a bounded, drop-in replacement for
 * `usePertandinganSocket` (`web/src/lib/live/socket.ts`) that translates the
 * frozen v1 emit names onto realtime v2.
 *
 * It exists so a screen can switch imports without rewriting its event code:
 *
 * | v1 emit                | v2 event                |
 * |---|---|
 * | `get-data-pertandingan`| `sync`                  |
 * | `input-skor`           | `score:add`             |
 * | `hapus-skor`           | `score:remove`          |
 * | `kontrol-ronde`        | `round:set`             |
 * | `timer-command`        | `timer:set/start/stop/reset` |
 *
 * The reverse direction reconstructs the legacy S→C surface from server state:
 * `handlers['data-pertandingan'](payload)`, `handlers['kontrol-ronde'](payload.ronde)`
 * and `handlers['timer-command'](…)` derived from `state.timer`.
 *
 * Two v1 behaviours have no v2 equivalent and are intentionally inert:
 * - `refresh-pertandingan` (the v2 server broadcasts state itself; there is no
 *   client-driven room refresh);
 * - the global `refresh` event (`window.location.reload()` in v1) — v2
 *   reconnects and re-syncs in place, so `onRefresh` is accepted but unused.
 *
 * The v2 token needs a `role` (+ `judgeNo` for judges); when the legacy screen
 * does not pass them explicitly the role is inferred from the legacy `name`
 * label (best effort only — a real juri screen must pass `role:'juri'` and its
 * `judgeNo` so scoring is bound correctly).
 */
import { useCallback, useEffect, useRef } from 'react'
import type {
  NilaiWire,
  PertandinganId,
  PertandinganType,
  TandingClientEvents,
  TandingPayloadWire,
  TimerCommandWire,
} from '@shared/live'
import { timerSeconds, type LiveRole, type LiveTimer } from '@shared/live-v2'
import type { LiveSocket, TandingHandlers } from '../socket'
import { useLiveMatch } from './use-live-match'

export interface UseLiveLegacySocketOptions {
  /** Legacy room prefix; identical vocabulary to v2 `LiveMatchType`. */
  type: PertandinganType
  /** Hidden `pertandingan_id`; `null`/`undefined` disables the hook. */
  pertandinganId: PertandinganId | null | undefined
  /** Informational handshake name (`"Tanding Juri"`, `"gelanggang"`, …). */
  name: string
  /** Print mode disables the socket. */
  enabled?: boolean
  /**
   * v2 capability role. Optional only for drop-in compile compatibility;
   * inferred from `name` when omitted.
   */
  role?: LiveRole
  /** Required for `role:'juri'` scoring. */
  judgeNo?: number
  /** Called on every (re)connect; the legacy screens re-emit get-data here. */
  onConnect?: (socket: LiveSocket) => void
  /** S→C handlers, same shape and names as the legacy hook. */
  handlers?: TandingHandlers
  /** Accepted for signature compatibility; v2 has no `refresh` event. */
  onRefresh?: () => void
}

export interface UseLiveLegacySocketResult {
  /**
   * The underlying v2 socket, typed as the legacy socket for drop-in
   * compatibility. Prefer the returned `emit` (it translates event names).
   */
  socket: LiveSocket | null
  connected: boolean
  emit: <E extends keyof TandingClientEvents>(
    event: E,
    ...args: Parameters<TandingClientEvents[E]>
  ) => void
}

/** Legacy label → v2 capability role, used only when `role` is omitted. */
export function inferLegacyRole(name: string): LiveRole {
  const normalized = name.toLowerCase()
  if (normalized.includes('juri')) return 'juri'
  if (normalized.includes('dewan')) return 'dewan'
  if (normalized.includes('display') || normalized.includes('layar')) return 'display'
  if (normalized.includes('timer') || normalized.includes('waktu')) return 'timer'
  if (normalized.includes('gelanggang') || normalized.includes('admin')) return 'admin'
  return 'display'
}

/** Parse a legacy id (`number | string`) into the v2 numeric match id. */
export function toLegacyMatchId(id: PertandinganId | null | undefined): number | null {
  if (id === null || id === undefined || id === '') return null
  const parsed = typeof id === 'number' ? id : Number(id)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

/**
 * Translate a v2 server timer into the legacy `timer-command` sequence the v1
 * display applied. A running timer is re-anchored with `set` + `start`; a
 * stopped one only needs `set` (which paints the paused value).
 */
export function legacyTimerCommands(
  timer: LiveTimer,
  now: number = Date.now(),
): TimerCommandWire[] {
  const seconds = timerSeconds(timer, now)
  if (timer.running) {
    return [
      { command: 'set', countdown: seconds },
      { command: 'start' },
    ]
  }
  return [{ command: 'set', countdown: seconds }]
}

/**
 * Drop-in legacy socket hook backed by the v2 hook + outbox.
 *
 * Mount it exactly where `usePertandinganSocket` was mounted; the returned
 * `emit` accepts the same event names and payload shapes.
 */
export function useLiveLegacySocket(
  options: UseLiveLegacySocketOptions,
): UseLiveLegacySocketResult {
  const { type, pertandinganId, name, enabled = true } = options
  const matchId = toLegacyMatchId(pertandinganId)
  const role = options.role ?? inferLegacyRole(name)

  const live = useLiveMatch({
    type,
    matchId,
    role,
    judgeNo: options.judgeNo,
    name,
    enabled: enabled && matchId !== null,
  })

  // Always forward to the latest props without re-registering effects.
  const latestRef = useRef(options)
  latestRef.current = options

  const { actions, sync } = live

  const emit = useCallback(
    (event: keyof TandingClientEvents, ...args: unknown[]): void => {
      switch (event) {
        case 'get-data-pertandingan':
          sync()
          return
        case 'input-skor': {
          const payload = args[0] as
            | { pertandinganId: PertandinganId; nomorJuri: number | string; nilai: NilaiWire }
            | undefined
          if (payload === undefined) return
          const nilai = payload.nilai
          void actions.scoreAdd({
            round: nilai.ronde,
            side: nilai.sudut,
            points: nilai.nilai,
            ...(nilai.indikator === undefined ? {} : { indicator: nilai.indikator }),
            ...(nilai.nilaiString === undefined ? {} : { label: nilai.nilaiString }),
          })
          return
        }
        case 'hapus-skor': {
          const payload = args[0] as
            | {
                pertandinganId: PertandinganId
                nomorJuri: number | string
                ronde: number
                sudut: 'merah' | 'biru'
              }
            | undefined
          if (payload === undefined) return
          void actions.scoreRemove({ round: payload.ronde, side: payload.sudut })
          return
        }
        case 'kontrol-ronde': {
          const payload = args[0] as
            | { pertandinganId: PertandinganId; ronde: number }
            | undefined
          if (payload === undefined) return
          void actions.roundSet({ round: payload.ronde })
          return
        }
        case 'timer-command': {
          const command = args[0] as TimerCommandWire | undefined
          if (command === undefined) return
          switch (command.command) {
            case 'start':
              void actions.timerStart()
              return
            case 'stop':
              void actions.timerStop()
              return
            case 'reset':
              void actions.timerReset()
              return
            case 'set': {
              const raw = Number(command.countdown)
              const seconds = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0
              void actions.timerSet({ seconds })
              return
            }
          }
          return
        }
        case 'refresh-pertandingan':
          // v2 has no client-driven room refresh: every mutation broadcast
          // reaches the room already. Nothing to emit.
          return
      }
    },
    [actions, sync],
  )

  // Legacy `onConnect` fires on the first connect and on every reconnect; the
  // `connected` flag transition is the v2 equivalent of the v1 connect event.
  const wasConnectedRef = useRef(false)
  useEffect(() => {
    if (live.connected && !wasConnectedRef.current) {
      wasConnectedRef.current = true
      latestRef.current.onConnect?.(live.socket as unknown as LiveSocket)
    } else if (!live.connected) {
      wasConnectedRef.current = false
    }
  }, [live.connected, live.socket])

  // `data-pertandingan` + `kontrol-ronde` reconstructed from the state payload.
  useEffect(() => {
    const payload = live.payload as TandingPayloadWire | null
    if (payload === null) return
    const handlers = latestRef.current.handlers
    handlers?.['data-pertandingan']?.(payload)
    if (typeof payload.ronde === 'number') {
      handlers?.['kontrol-ronde']?.(payload.ronde)
    }
  }, [live.payload])

  // `timer-command` reconstructed from the server timer; only when the timer
  // actually changed (state frames for scoring carry the same timer).
  const lastTimerSignatureRef = useRef<string | null>(null)
  useEffect(() => {
    const timer = live.timer.timer
    if (timer === null) {
      lastTimerSignatureRef.current = null
      return
    }
    const signature = `${timer.mode}:${timer.running}:${timer.startedAt}:${timer.durationSeconds}`
    if (signature === lastTimerSignatureRef.current) return
    lastTimerSignatureRef.current = signature
    const handler = latestRef.current.handlers?.['timer-command']
    if (handler === undefined) return
    for (const command of legacyTimerCommands(timer)) handler(command)
  }, [live.timer])

  return {
    socket: live.socket as unknown as LiveSocket | null,
    connected: live.connected,
    emit: emit as UseLiveLegacySocketResult['emit'],
  }
}
