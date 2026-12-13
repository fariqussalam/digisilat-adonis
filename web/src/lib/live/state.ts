import {
  formatLiveClock,
  timerSeconds,
  type LiveMatchType,
  type LiveState,
  type LiveTimer,
} from '@shared/realtime'

export interface LiveStore<TPayload = unknown> {
  matchId: number | null
  type: LiveMatchType | null
  initialized: boolean
  version: number
  payload: TPayload | null
  timer: LiveTimer | null
  appliedFrames: number
  droppedFrames: number
}

interface LiveReduceResult<TPayload = unknown> {
  store: LiveStore<TPayload>
  requestSync: boolean
  syncSinceVersion?: number
}

export function initialLiveStore<TPayload = unknown>(): LiveStore<TPayload> {
  return {
    matchId: null,
    type: null,
    initialized: false,
    version: 0,
    payload: null,
    timer: null,
    appliedFrames: 0,
    droppedFrames: 0,
  }
}

interface AnchoredLiveTimer {
  timer: LiveTimer
  seconds: number
  display: string
}

function anchorLiveTimer(timer: LiveTimer, now: number = Date.now()): AnchoredLiveTimer {
  const normalized: LiveTimer = {
    ...timer,
    durationSeconds: Math.max(0, Math.floor(timer.durationSeconds)),
  }
  const seconds = timerSeconds(normalized, now)
  return { timer: normalized, seconds, display: formatLiveClock(seconds) }
}

function dropFrame<TPayload>(store: LiveStore<TPayload>): LiveReduceResult<TPayload> {
  return {
    store: { ...store, droppedFrames: store.droppedFrames + 1 },
    requestSync: false,
  }
}

export function applyLiveStateFrame<TPayload>(
  store: LiveStore<TPayload>,
  frame: LiveState<LiveMatchType, TPayload>,
  now: number = Date.now(),
): LiveReduceResult<TPayload> {
  if (store.initialized && store.matchId !== null && frame.matchId !== store.matchId) {
    return dropFrame(store)
  }
  if (store.initialized && frame.version <= store.version) {
    return dropFrame(store)
  }

  const gap = store.initialized && frame.version > store.version + 1
  const previousVersion = store.version
  const anchored = anchorLiveTimer(frame.timer, now)
  const next: LiveStore<TPayload> = {
    matchId: frame.matchId,
    type: frame.type,
    initialized: true,
    version: frame.version,
    payload: frame.payload,
    timer: anchored.timer,
    appliedFrames: store.appliedFrames + 1,
    droppedFrames: store.droppedFrames,
  }

  return gap
    ? { store: next, requestSync: true, syncSinceVersion: previousVersion }
    : { store: next, requestSync: false }
}

export function applyLiveTimerFrame<TPayload>(
  store: LiveStore<TPayload>,
  timer: LiveTimer,
  now: number = Date.now(),
  matchId?: number,
): LiveReduceResult<TPayload> {
  if (matchId !== undefined && store.matchId !== null && matchId !== store.matchId) {
    return dropFrame(store)
  }
  const anchored = anchorLiveTimer(timer, now)
  return {
    store: { ...store, timer: anchored.timer },
    requestSync: false,
  }
}

export function selectLiveState<TPayload>(
  store: LiveStore<TPayload>,
): LiveState<LiveMatchType, TPayload> | null {
  if (
    !store.initialized ||
    store.matchId === null ||
    store.type === null ||
    store.timer === null
  ) {
    return null
  }
  return {
    matchId: store.matchId,
    type: store.type,
    version: store.version,
    payload: store.payload as TPayload,
    timer: store.timer,
  }
}

export interface LiveTimerView {
  timer: LiveTimer | null
  seconds: number
  display: string
  running: boolean
  mode: LiveTimer['mode'] | null
}

const EMPTY_LIVE_TIMER: LiveTimerView = {
  timer: null,
  seconds: 0,
  display: '',
  running: false,
  mode: null,
}

export function selectLiveTimer(
  store: LiveStore<unknown>,
  now: number = Date.now(),
): LiveTimerView {
  if (store.timer === null) return EMPTY_LIVE_TIMER
  const anchored = anchorLiveTimer(store.timer, now)
  return {
    timer: anchored.timer,
    seconds: anchored.seconds,
    display: anchored.display,
    running: anchored.timer.running,
    mode: anchored.timer.mode,
  }
}
