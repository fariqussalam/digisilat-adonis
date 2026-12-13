/**
 * Realtime v2 frame reducer — the client half of the version/dedupe protocol.
 *
 * Rules (docs/REALTIME_V2.md §5):
 * - drop a frame whose `version` is <= the known version (out-of-order / replay);
 * - a gap (`version > known + 1`) is applied (every frame is a full snapshot)
 *   but reports `requestSync` for the caller to emit `sync`;
 * - a frame for a different match is dropped defensively (late broadcast around
 *   a match change);
 * - the server timer is re-anchored on every frame: `timerSeconds()` derives the
 *   display from `startedAt`/`durationSeconds`/`running`, so client clock drift
 *   never accumulates.
 *
 * Pure functions only — the hook dispatches these and paints the result.
 */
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
  /** True once at least one state frame (or sync ack) was applied. */
  initialized: boolean
  version: number
  payload: TPayload | null
  timer: LiveTimer | null
  appliedFrames: number
  droppedFrames: number
}

export type LiveStoreAction<TPayload = unknown> =
  | { type: 'reset' }
  | { type: 'state'; frame: LiveState<LiveMatchType, TPayload>; now?: number }
  | { type: 'timer'; timer: LiveTimer; matchId?: number; now?: number }

export interface LiveReduceResult<TPayload = unknown> {
  store: LiveStore<TPayload>
  /** True when the caller must emit `sync` (a version gap was detected). */
  requestSync: boolean
  /** Last known version to pass as `sync.sinceVersion`. */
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

/** Server timer + the display values derived from it at `now`. */
export interface AnchoredLiveTimer {
  timer: LiveTimer
  seconds: number
  display: string
}

/**
 * Re-anchor a server timer. The stored fields are server truth; only a
 * non-negative integer `durationSeconds` is normalised defensively.
 */
export function anchorLiveTimer(timer: LiveTimer, now: number = Date.now()): AnchoredLiveTimer {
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

/** Apply one full `state` frame (also used for the `sync` ack's state). */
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

/**
 * Apply a `timer:state` frame. Timers have no version of their own; they are
 * server-authoritative and simply re-anchor the stored timer.
 */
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

/** Dispatch one reducer action (used by the hook and by unit tests). */
export function reduceLiveStore<TPayload>(
  store: LiveStore<TPayload>,
  action: LiveStoreAction<TPayload>,
): LiveReduceResult<TPayload> {
  switch (action.type) {
    case 'reset':
      return { store: initialLiveStore<TPayload>(), requestSync: false }
    case 'state':
      return applyLiveStateFrame(store, action.frame, action.now)
    case 'timer':
      return applyLiveTimerFrame(store, action.timer, action.now, action.matchId)
  }
}

/** Full state envelope for consumers, or `null` before the first frame. */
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

/** Display-facing timer view (recomputed every render/tick). */
export interface LiveTimerView {
  /** Raw server timer; `null` before the first frame. */
  timer: LiveTimer | null
  seconds: number
  /** `mm:ss`; `''` before the first frame (legacy parity). */
  display: string
  running: boolean
  mode: LiveTimer['mode'] | null
}

export const EMPTY_LIVE_TIMER: LiveTimerView = {
  timer: null,
  seconds: 0,
  display: '',
  running: false,
  mode: null,
}

/** Derive the display timer at wall clock `now` (`timerSeconds` re-anchor). */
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
