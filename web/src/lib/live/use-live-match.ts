import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  LiveAck,
  LiveErrorCode,
  LiveMatchFinishPayload,
  LiveMatchType,
  LivePresence,
  LiveRole,
  LiveRoundSetPayload,
  LiveScoreAddPayload,
  LiveScoreRemovePayload,
  LiveSeniCommandPayload,
  LiveState,
  LiveTimerSetPayload,
} from '@shared/realtime'
import {
  createOutbox,
  type Outbox,
  type OutboxMutationEvent,
  type OutboxPayload,
} from './outbox'
import {
  createLiveSocket,
  type LiveClientSocket,
  type LiveSocketController,
} from './socket'
import {
  applyLiveStateFrame,
  applyLiveTimerFrame,
  initialLiveStore,
  selectLiveState,
  selectLiveTimer,
  type LiveStore,
  type LiveTimerView,
} from './state'
import { useTid } from '../tournament'
import { getLiveToken, type LiveTokenKey } from './token'

interface UseLiveMatchOptions {
  type: LiveMatchType
  matchId: number | null | undefined
  role: LiveRole
  judgeNo?: number
  name?: string
  enabled?: boolean
}

type LiveScoreAddInput = Omit<LiveScoreAddPayload, 'matchId' | 'eventId'>
type LiveScoreRemoveInput = Omit<LiveScoreRemovePayload, 'matchId' | 'eventId'>
type LiveRoundSetInput = Omit<LiveRoundSetPayload, 'matchId' | 'eventId'>
type LiveMatchFinishInput = Omit<LiveMatchFinishPayload, 'matchId' | 'eventId'>
type LiveTimerSetInput = Omit<LiveTimerSetPayload, 'matchId' | 'eventId'>
type LiveSeniCommandInput = Omit<LiveSeniCommandPayload, 'matchId' | 'eventId'>

interface LiveMatchActions {
  scoreAdd: (input: LiveScoreAddInput) => Promise<LiveAck>
  scoreRemove: (input: LiveScoreRemoveInput) => Promise<LiveAck>
  roundSet: (input: LiveRoundSetInput) => Promise<LiveAck>
  matchStart: () => Promise<LiveAck>
  matchFinish: (input: LiveMatchFinishInput) => Promise<LiveAck>
  timerSet: (input: LiveTimerSetInput) => Promise<LiveAck>
  timerStart: () => Promise<LiveAck>
  timerStop: () => Promise<LiveAck>
  timerReset: () => Promise<LiveAck>
  seniCommand: (input: LiveSeniCommandInput) => Promise<LiveAck>
}

export interface LiveClientError {
  code: LiveErrorCode
  message: string
  eventId?: string
  source: 'ack' | 'server' | 'outbox' | 'token' | 'socket'
}

interface UseLiveMatchResult<TPayload = unknown> {
  state: LiveState<LiveMatchType, TPayload> | null
  payload: TPayload | null
  timer: LiveTimerView
  version: number
  connected: boolean
  presence: LivePresence | null
  actions: LiveMatchActions
  error: LiveClientError | null
  sync: (sinceVersion?: number) => void
  clearError: () => void
  socket: LiveClientSocket | null
}

function describeError(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export function useLiveMatch<TPayload = unknown>(
  options: UseLiveMatchOptions,
): UseLiveMatchResult<TPayload> {
  const { type, matchId, role, judgeNo, enabled = true } = options
  const tournamentId = useTid()

  const activeMatchId =
    typeof matchId === 'number' && Number.isFinite(matchId) && matchId > 0 ? matchId : null
  const active = enabled && activeMatchId !== null

  const [store, setStore] = useState<LiveStore<TPayload>>(() => initialLiveStore<TPayload>())
  const storeRef = useRef(store)
  storeRef.current = store

  const [connected, setConnected] = useState(false)
  const [presence, setPresence] = useState<LivePresence | null>(null)
  const [error, setError] = useState<LiveClientError | null>(null)
  const [socket, setSocket] = useState<LiveClientSocket | null>(null)
  const [nowTick, setNowTick] = useState(() => Date.now())

  const controllerRef = useRef<LiveSocketController | null>(null)
  const outboxRef = useRef<Outbox | null>(null)

  useEffect(() => {
    if (!active || activeMatchId === null) {
      controllerRef.current?.disconnect()
      controllerRef.current = null
      outboxRef.current?.dispose()
      outboxRef.current = null
      const empty = initialLiveStore<TPayload>()
      storeRef.current = empty
      setStore(empty)
      setConnected(false)
      setPresence(null)
      setSocket(null)
      return
    }

    let cancelled = false

    // Start in the paused state: mutations tapped before the token/socket are
    // ready wait here instead of failing, and replay in order on connect.
    const outbox = createOutbox({
      transport: {
        send: (event, payload, ack) => {
          const controller = controllerRef.current
          if (controller === null) {
            ack({ ok: false, code: 'INTERNAL', message: 'live socket is not ready' })
            return
          }
          controller.send(event, payload as never, ack)
        },
      },
      onError: (failure) => {
        setError({
          code: failure.code,
          message: failure.message,
          eventId: failure.eventId,
          source: 'outbox',
        })
      },
    })
    outbox.pause()
    outboxRef.current = outbox

    const tokenKey: LiveTokenKey = {
      tournamentId,
      type,
      matchId: activeMatchId,
      role,
      ...(judgeNo === undefined ? {} : { judgeNo }),
    }

    const resetState = (): void => {
      const empty = initialLiveStore<TPayload>()
      storeRef.current = empty
      setStore(empty)
    }

    const applyState = (frame: LiveState): void => {
      const result = applyLiveStateFrame<TPayload>(
        storeRef.current,
        frame as unknown as LiveState<LiveMatchType, TPayload>,
        Date.now(),
      )
      storeRef.current = result.store
      setStore(result.store)
      if (result.requestSync) controllerRef.current?.sync(result.syncSinceVersion)
    }

    const applyTimer = (timer: LiveStore<TPayload>['timer']): void => {
      if (timer === null) return
      const result = applyLiveTimerFrame(storeRef.current, timer, Date.now())
      storeRef.current = result.store
      setStore(result.store)
    }

    // A new identity always starts from an empty frame (no stale match paint).
    resetState()

    void (async () => {
      try {
        const token = await getLiveToken(tokenKey)
        if (cancelled) return

        const controller = createLiveSocket({
          token: token.token,
          matchId: activeMatchId,
          sinceVersion: () =>
            storeRef.current.initialized ? storeRef.current.version : undefined,
          refreshToken: () =>
            getLiveToken(tokenKey, { force: true }).then((fresh) => fresh.token),
          handlers: {
            onState: applyState,
            onTimerState: (timer) => {
              applyTimer(timer)
            },
            onPresence: (next) => {
              if (next.matchId === activeMatchId) setPresence(next)
            },
            onError: (serverError) => {
              setError({
                code: serverError.code,
                message: serverError.message,
                eventId: serverError.eventId,
                source: 'server',
              })
              if (serverError.eventId !== undefined) {
                outbox.reject(serverError.eventId, serverError.code, serverError.message)
              }
            },
            onConnect: () => {
              setConnected(true)
              outbox.resume()
            },
            onDisconnect: () => {
              setConnected(false)
              setPresence(null)
              outbox.pause()
            },
            onConnectError: (message) => {
              setError({ code: 'INTERNAL', message: `live socket: ${message}`, source: 'socket' })
            },
          },
        })

        if (cancelled) {
          controller.disconnect()
          return
        }
        controllerRef.current = controller
        setSocket(controller.socket)
      } catch (cause) {
        if (cancelled) return
        setError({ code: 'INTERNAL', message: describeError(cause), source: 'token' })
      }
    })()

    return () => {
      cancelled = true
      outbox.dispose()
      controllerRef.current?.disconnect()
      controllerRef.current = null
      setSocket(null)
      setConnected(false)
    }
  }, [active, activeMatchId, tournamentId, type, role, judgeNo])

  // Recompute the derived timer immediately when a new timer frame lands, then
  // tick every 100 ms while the server says the clock is running.
  useEffect(() => {
    setNowTick(Date.now())
  }, [store.timer])

  useEffect(() => {
    if (store.timer?.running !== true) return
    const handle = window.setInterval(() => setNowTick(Date.now()), 100)
    return () => window.clearInterval(handle)
  }, [store.timer])

  const timer: LiveTimerView = useMemo(
    () => selectLiveTimer(store, nowTick),
    [store, nowTick],
  )
  const state = useMemo(() => selectLiveState(store), [store])
  const payload = store.initialized ? (store.payload as TPayload) : null

  const enqueue = useCallback(
    (event: OutboxMutationEvent, actionPayload: OutboxPayload): Promise<LiveAck> => {
      if (activeMatchId === null) {
        return Promise.resolve({ ok: false, code: 'INTERNAL', message: 'live match is not loaded' })
      }
      const outbox = outboxRef.current
      if (outbox === null) {
        return Promise.resolve({ ok: false, code: 'INTERNAL', message: 'live socket is not ready' })
      }
      return outbox.enqueue(event, { matchId: activeMatchId, ...actionPayload })
    },
    [activeMatchId],
  )

  const actions = useMemo<LiveMatchActions>(
    () => ({
      scoreAdd: (input) => enqueue('score:add', { ...input }),
      scoreRemove: (input) => enqueue('score:remove', { ...input }),
      roundSet: (input) => enqueue('round:set', { ...input }),
      matchStart: () => enqueue('match:start', {}),
      matchFinish: (input) => enqueue('match:finish', { ...input }),
      timerSet: (input) => enqueue('timer:set', { ...input }),
      timerStart: () => enqueue('timer:start', {}),
      timerStop: () => enqueue('timer:stop', {}),
      timerReset: () => enqueue('timer:reset', {}),
      seniCommand: (input) => enqueue('seni:command', { ...input }),
    }),
    [enqueue],
  )

  const sync = useCallback((sinceVersion?: number) => {
    const known = sinceVersion ?? (storeRef.current.initialized ? storeRef.current.version : undefined)
    controllerRef.current?.sync(known)
  }, [])

  const clearError = useCallback(() => setError(null), [])

  return {
    state,
    payload,
    timer,
    version: store.version,
    connected,
    presence,
    actions,
    error,
    sync,
    clearError,
    socket,
  }
}
