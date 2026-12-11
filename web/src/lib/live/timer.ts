/**
 * `useTimer` / `useTimerRemote` — the easytimer replacement for tanding
 * (spec §2.3, §3.3, §3.5, §5).
 *
 * easytimer ran with `{precision:'secondTenths', countdown:true}` and the page
 * printed `getTimeValues().toString().substring(3)` (i.e. `mm:ss`). The hook
 * reproduces the *local* clock with a 100 ms interval and a `performance.now()`
 * deadline, so a busy event loop cannot make the countdown drift.
 *
 * The server persists nothing (`contract.ts:286-302`); every timer page starts
 * at 0 and loses its clock on reload (spec Q34, preserved).
 *
 * Tanding command shapes (`tanding-timer.js:73-96`):
 *   `{ command:'set', countdown:N }`, `{ command:'start' }`,
 *   `{ command:'stop' }` (**no** countdown), `{ command:'reset' }`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TimerCommandWire } from '@shared/live'

export type TandingTimerMode = 'tanding-countdown'

/** Format `mm:ss` exactly like `getTimeValues().toString().substring(3)`. */
export function formatClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0
  // `.substring(3)` drops the hours field; a value of 3600 therefore prints
  // "00:00" (legacy quirk kept verbatim rather than "corrected").
  const withinHour = safe % 3600
  const minutes = Math.floor(withinHour / 60)
  const seconds = withinHour % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export interface TandingTimer {
  /** Whole seconds left (count-down) — legacy `state.countdown`. */
  value: number
  running: boolean
  /** `false` until a command paints the clock (legacy starts with an empty div). */
  touched: boolean
  /** `mm:ss`, or `''` before the first command. */
  display: string
  start: () => void
  stop: () => void
  reset: () => void
  set: (seconds: number) => void
}

export interface UseTimerOptions {
  mode: TandingTimerMode
  /** Initial seconds (always 0 in legacy; exposed for tests). */
  initialValue?: number
}

export function useTimer(options: UseTimerOptions): TandingTimer {
  void options.mode // only the tanding count-down mode exists in this workstream
  const [value, setValue] = useState(options.initialValue ?? 0)
  const [running, setRunning] = useState(false)
  const [touched, setTouched] = useState(false)

  const valueRef = useRef(value)
  valueRef.current = value
  const runningRef = useRef(running)
  runningRef.current = running
  const deadlineRef = useRef<number | null>(null)

  useEffect(() => {
    if (!running) return

    const tick = () => {
      const deadline = deadlineRef.current
      const remaining = deadline === null ? 0 : Math.ceil((deadline - performance.now()) / 1000)
      const clamped = Math.max(0, remaining)
      setValue(clamped)
      if (clamped <= 0) {
        deadlineRef.current = null
        setRunning(false)
      }
    }

    tick()
    const interval = window.setInterval(tick, 100)
    return () => window.clearInterval(interval)
  }, [running])

  const start = useCallback(() => {
    const seconds = valueRef.current
    setTouched(true)
    if (seconds <= 0) {
      // easytimer starting a count-down at 0 ends immediately at "00:00".
      deadlineRef.current = null
      setValue(0)
      setRunning(false)
      return
    }
    deadlineRef.current = performance.now() + seconds * 1000
    setRunning(true)
  }, [])

  const stop = useCallback(() => {
    const deadline = deadlineRef.current
    if (deadline !== null) {
      const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000))
      deadlineRef.current = null
      setValue(remaining)
    }
    setRunning(false)
  }, [])

  const reset = useCallback(() => {
    deadlineRef.current = null
    setValue(0)
    setTouched(true)
    setRunning(false)
  }, [])

  const set = useCallback((seconds: number) => {
    const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
    deadlineRef.current = null
    setValue(safe)
    setTouched(true)
    setRunning(false)
  }, [])

  return useMemo(
    () => ({
      value,
      running,
      touched,
      display: touched ? formatClock(value) : '',
      start,
      stop,
      reset,
      set,
    }),
    [value, running, touched, start, stop, reset, set],
  )
}

/**
 * Apply a remote `timer-command` exactly like `tanding-display.js:161-179`:
 * - `start` → resume from the current value,
 * - `stop`  → pause from the last tick (tanding carries no countdown),
 * - `reset` → zero, stop, then start (leaves it running; at 0 it ends at once),
 * - `set`   → zero, set `countdown`, start+stop (paused display).
 *
 * The timer page itself does not listen to the echo (spec §3.5/Q34); only the
 * display uses this.
 */
export function useTimerRemote(timer: TandingTimer): (command: TimerCommandWire) => void {
  return useCallback(
    (command: TimerCommandWire) => {
      switch (command.command) {
        case 'start':
          timer.start()
          break
        case 'stop':
          timer.stop()
          break
        case 'reset':
          timer.reset()
          timer.start()
          break
        case 'set': {
          const raw = Number(command.countdown)
          timer.set(Number.isFinite(raw) ? raw : 0)
          break
        }
      }
    },
    [timer],
  )
}
