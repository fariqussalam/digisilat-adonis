/**
 * Live hooks for the seni screens, now on realtime v2.
 *
 * The screens keep the legacy `{ payload, connected, emit }` surface
 * (`useSeniLive` / `useSeniSocket`); inside, the v2 client
 * (`web/src/lib/live/v2`) owns the connection:
 *
 * - `io('/live', { auth: { token } })`, where the token is scoped to
 *   `(type, matchId, role, judgeNo)`; the juri screens therefore reconnect and
 *   re-token when the selected judge slot changes and stay offline while no
 *   slot is chosen (legacy slot-selection UX, no accidental scoring);
 * - every legacy emit is translated to a v2 mutation and goes through the
 *   outbox (eventId + ack + retry), never a bare socket emit:
 *
 *   | legacy emit                  | v2 event(s)                                  |
 *   |-------------------------------|----------------------------------------------|
 *   | `get-data-pertandingan-seni`  | `sync`                                       |
 *   | `input-skor-pengurangan`      | `seni:command` kind `pengurangan`            |
 *   | `input-skor-kemantapan`       | `seni:command` kind `kemantapan`             |
 *   | `input-skor-hukuman`          | `seni:command` kind `hukuman`                |
 *   | `hapus-skor-hukuman`          | `seni:command` kind `remove-hukuman`         |
 *   | `input-skor-ganda`            | `seni:command` kind `ganda`                  |
 *   | `input-skor-hukuman-ganda`    | `seni:command` kind `hukuman-ganda` (gap)    |
 *   | `hapus-skor-hukuman-ganda`    | `seni:command` kind `remove-ganda`           |
 *   | `set-diskualifikasi`          | `seni:command` kind `disqualify`             |
 *   | `seni-pengumuman-skor`        | `seni:command` kind `publish`                |
 *   | `timer-command`               | `timer:set/start/stop/reset`                 |
 *   | `refresh-pertandingan`        | none (v2 broadcasts state to the room)       |
 *
 * The `data` of a `seni:command` keeps the legacy payload shape (the server
 * reads `nomorJurus`/`nilai`/`kategori`/`kategoriNilai`); the judge number comes
 * from the signed token, so only `hukuman-ganda` still forwards `kategori` as
 * the router's `inputSkorHukumanGanda(kategori)` argument.
 *
 * The payload the screens render is still the frozen `data-pertandingan-seni`
 * document (`state.payload`, validated by `seniLivePayloadSchema`); the loader's
 * `initialPayload` paints the first frame exactly as before.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  SENI_HALAMAN_SCREEN_PATH,
  SENI_POOL_SCREEN_PATH,
  seniHalamanScreenResponseSchema,
  seniLivePayloadSchema,
  seniPoolScreenResponseSchema,
  type SeniHalamanRole,
  type SeniLivePayload,
  type SeniTimerCommand,
  type SeniTipe,
} from '@shared/live-seni'
import {
  SENI_JADWAL_ALL_SCREEN_PATH,
  SENI_JADWAL_SCREEN_PATH,
  seniJadwalResponseSchema,
} from '@shared/jadwal'
import type { LiveRole } from '@shared/live-v2'
import { fetchScreen } from '../../../api'
import { useLiveMatch, type LiveClientError, type LiveTimerView } from '../../../lib/live/v2'
import { openScorePdf } from '../../../lib/mutations'
import { apiWrite } from '../../../lib/api-client'
import { z } from 'zod'

/* ------------------------------------------------------------------------- */
/* Socket event maps (kept in sync with src/realtime/contract.ts by hand)     */
/* ------------------------------------------------------------------------- */

export interface SeniClientToServerEvents {
  'get-data-pertandingan-seni': (payload: { pertandinganId: number | string }) => void
  'input-skor-pengurangan': (payload: {
    pertandinganId: number | string
    nomorJuri: number | string
    nilai: { nomorJurus: number | string; nilai: number }
  }) => void
  'input-skor-kemantapan': (payload: {
    pertandinganId: number | string
    nomorJuri: number | string
    nilai: number
  }) => void
  'input-skor-hukuman': (payload: {
    pertandinganId: number | string
    nomorJuri: number | string
    hukuman: { kategori: string; nilai: number }
  }) => void
  'hapus-skor-hukuman': (payload: { pertandinganId: number | string; nomorJuri: number | string }) => void
  'set-diskualifikasi': (payload: { pertandinganId: number | string; nomorJuri: number | string }) => void
  'seni-pengumuman-skor': (payload: { pertandinganId: number | string }) => void
  'input-skor-ganda': (payload: {
    pertandinganId: number | string
    nomorJuri: number | string
    nilai: number
    kategoriNilai: string
  }) => void
  'input-skor-hukuman-ganda': (payload: {
    pertandinganId: number | string
    nomorJuri: number | string
    kategori: string
  }) => void
  'hapus-skor-hukuman-ganda': (payload: {
    pertandinganId: number | string
    nomorJuri: number | string
  }) => void
  'timer-command': (payload: SeniTimerCommand) => void
  'refresh-pertandingan': (payload: number | string) => void
}

/**
 * Legacy server→client names, kept only as documentation: realtime v2 delivers
 * the same information as `state`/`timer:state` frames (there is no `refresh`).
 */
export interface SeniServerToClientEvents {
  'data-pertandingan-seni': (payload: unknown) => void
  'timer-command': (payload: SeniTimerCommand) => void
  refresh: () => void
}

/** One legacy emit, typed by its original wire payload. */
export type SeniPayloadOf<E extends keyof SeniClientToServerEvents> = Parameters<
  SeniClientToServerEvents[E]
>[0]

export type SeniEmit = <E extends keyof SeniClientToServerEvents>(
  event: E,
  payload: Parameters<SeniClientToServerEvents[E]>[0],
) => void

/* ------------------------------------------------------------------------- */
/* Screen loader queries                                                      */
/* ------------------------------------------------------------------------- */

function encode(value: string): string {
  return encodeURIComponent(value)
}

export function useSeniPoolQuery(nomorPool: string) {
  return useQuery({
    queryKey: ['seni', 'pool', nomorPool],
    queryFn: ({ signal }) =>
      fetchScreen(
        SENI_POOL_SCREEN_PATH.replace(':nomor', encode(nomorPool)),
        seniPoolScreenResponseSchema,
        { signal },
      ),
    retry: false,
  })
}

export function useSeniHalamanQuery(
  nomorPool: string,
  halaman: SeniHalamanRole,
  forPrinted: boolean,
) {
  return useQuery({
    queryKey: ['seni', 'halaman', nomorPool, halaman, forPrinted],
    queryFn: ({ signal }) => {
      const url =
        SENI_HALAMAN_SCREEN_PATH.replace(':nomor', encode(nomorPool)).replace(
          ':halaman',
          encode(halaman),
        ) + (forPrinted ? '?for_printed=1' : '')
      return fetchScreen(url, seniHalamanScreenResponseSchema, { signal })
    },
    retry: false,
  })
}

/**
 * Read-only pool schedule. Owned by pages-jadwal (`src/modules/schedules/screens.ts`);
 * the pool variant is the same data as `/pertandingan/lihat-jadwal/pool/:n`.
 * `null` asks for the unfiltered `/seni/jadwal` list.
 */
export function useSeniJadwalQuery(nomorPool: string | null) {
  return useQuery({
    queryKey: ['seni', 'jadwal', nomorPool],
    queryFn: ({ signal }) => {
      const url =
        nomorPool === null
          ? SENI_JADWAL_ALL_SCREEN_PATH
          : SENI_JADWAL_SCREEN_PATH.replace(':nomor_pool', encode(nomorPool))
      return fetchScreen(url, seniJadwalResponseSchema, { signal })
    },
    retry: false,
  })
}

/* ------------------------------------------------------------------------- */
/* Socket (realtime v2)                                                       */
/* ------------------------------------------------------------------------- */

/** Handshake room types this workstream opens (`seni` is the admin page room). */
export type SeniRoomType = SeniTipe | 'seni'

/** Coerce a judge slot into the v2 1..5 range (`undefined` = not chosen yet). */
function normalizeJudgeNo(value: number | null | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined
  return value >= 1 && value <= 5 ? value : undefined
}

export interface UseSeniSocketOptions {
  tipe: SeniRoomType
  pertandinganId: number | null
  name: string
  /** v2 capability role bound into the signed token (server-enforced). */
  role: LiveRole
  /** Selected judge slot 1..5; required for `role: 'juri'`. */
  judgeNo?: number | null
  enabled?: boolean
  /**
   * Legacy knob (emit `get-data-pertandingan-seni` on connect). v2 always syncs
   * on every (re)connect, so the flag is accepted for signature parity only.
   */
  requestData?: boolean
  onPayload?: (payload: SeniLivePayload) => void
}

export interface UseSeniSocketResult {
  emit: SeniEmit
  connected: boolean
  /** Server-authoritative timer, re-anchored every 100 ms while running. */
  timer: LiveTimerView
  /** Last ack/outbox/token/socket failure, for an inline Bootstrap alert. */
  error: LiveClientError | null
  clearError: () => void
}

/**
 * One realtime v2 connection per screen, scoped by the signed `/live` token to
 * `(type, matchId, role, judgeNo)`.
 *
 * A juri pad only connects once a judge slot is selected: the token and the
 * `score:*`/`seni:command` rights are judge-scoped, so a slot-less pad stays on
 * the loader payload and drops emits (legacy slot-selection UX). Changing the
 * slot changes the identity, so `useLiveMatch` tears the socket down, mints a
 * fresh token and re-syncs.
 *
 * The emit surface is still the legacy event names the screens call; every
 * mutation is translated to a v2 event and queued through the client outbox
 * (`eventId`, ack timeout, retry, reconnect replay). Ack failures land in
 * `error` instead of being dropped.
 */
export function useSeniSocket(options: UseSeniSocketOptions): UseSeniSocketResult {
  const { tipe, pertandinganId, name, role, enabled = true } = options
  const judgeNo = role === 'juri' ? normalizeJudgeNo(options.judgeNo) : undefined
  const active = enabled && pertandinganId !== null && (role !== 'juri' || judgeNo !== undefined)

  const live = useLiveMatch<SeniLivePayload>({
    type: tipe,
    matchId: pertandinganId,
    role,
    ...(judgeNo === undefined ? {} : { judgeNo }),
    name,
    enabled: active,
  })

  // Forward each applied state frame to the owning screen without re-rendering
  // the socket wiring (the handler lives in a ref).
  const payloadHandler = useRef(options.onPayload)
  payloadHandler.current = options.onPayload
  useEffect(() => {
    if (live.payload !== null) payloadHandler.current?.(live.payload)
  }, [live.payload])

  const { actions, sync } = live

  const emit = useCallback<SeniEmit>(
    (event, payload) => {
      // Never emit without an identity: no match, print mode, or (for a juri
      // pad) no selected judge slot.
      if (!active) return
      switch (event) {
        case 'get-data-pertandingan-seni':
          // v2 `sync`: the ack carries the full state frame.
          sync()
          return
        case 'seni-pengumuman-skor':
          void actions.seniCommand({ kind: 'publish' })
          return
        case 'input-skor-pengurangan': {
          const data = payload as SeniPayloadOf<'input-skor-pengurangan'>
          void actions.seniCommand({ kind: 'pengurangan', data: { ...data } })
          return
        }
        case 'input-skor-kemantapan': {
          const data = payload as SeniPayloadOf<'input-skor-kemantapan'>
          void actions.seniCommand({ kind: 'kemantapan', data: { ...data } })
          return
        }
        case 'input-skor-hukuman': {
          const data = payload as SeniPayloadOf<'input-skor-hukuman'>
          void actions.seniCommand({ kind: 'hukuman', data: { ...data } })
          return
        }
        case 'hapus-skor-hukuman': {
          const data = payload as SeniPayloadOf<'hapus-skor-hukuman'>
          void actions.seniCommand({ kind: 'remove-hukuman', data: { ...data } })
          return
        }
        case 'input-skor-ganda': {
          // Router needs the exact `nilai` + `kategoriNilai` keys.
          const data = payload as SeniPayloadOf<'input-skor-ganda'>
          void actions.seniCommand({ kind: 'ganda', data: { ...data } })
          return
        }
        case 'input-skor-hukuman-ganda': {
          // Router maps this kind to `inputSkorHukumanGanda(kategori)`; the
          // judge number comes from the judge-scoped token.
          const data = payload as SeniPayloadOf<'input-skor-hukuman-ganda'>
          void actions.seniCommand({ kind: 'hukuman-ganda', data: { kategori: data.kategori } })
          return
        }
        case 'hapus-skor-hukuman-ganda': {
          const data = payload as SeniPayloadOf<'hapus-skor-hukuman-ganda'>
          void actions.seniCommand({ kind: 'remove-ganda', data: { ...data } })
          return
        }
        case 'set-diskualifikasi': {
          const data = payload as SeniPayloadOf<'set-diskualifikasi'>
          void actions.seniCommand({ kind: 'disqualify', data: { ...data } })
          return
        }
        case 'timer-command': {
          const command = payload as SeniPayloadOf<'timer-command'>
          switch (String(command.command)) {
            case 'start':
              void actions.timerStart()
              return
            case 'stop':
              // The server freezes `durationSeconds` from its own `startedAt`;
              // the legacy `countdown` (elapsed) is informational only.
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
            default:
              return
          }
        }
        case 'refresh-pertandingan':
          // v2 has no client-driven room refresh: every accepted mutation
          // broadcasts `state` to `v2:match:<id>` already.
          return
      }
    },
    [active, actions, sync],
  )

  return {
    emit,
    connected: live.connected,
    timer: live.timer,
    error: live.error,
    clearError: live.clearError,
  }
}

export interface UseSeniLiveOptions {
  tipe: SeniRoomType
  pertandinganId: number | null
  name: string
  /** v2 capability role bound into the signed token (server-enforced). */
  role: LiveRole
  /** Selected judge slot 1..5; required for `role: 'juri'`. */
  judgeNo?: number | null
  initialPayload?: unknown
  enabled?: boolean
  requestData?: boolean
}

export interface UseSeniLiveResult {
  payload: SeniLivePayload | null
  connected: boolean
  emit: SeniEmit
  /** Server-authoritative timer (count-up for seni). */
  timer: LiveTimerView
  error: LiveClientError | null
  clearError: () => void
}

/**
 * Socket-driven payload state. The loader's `initialPayload` paints the first
 * frame (essential for `?for_printed=1`); later frames come from the v2
 * `state.payload` (`data-pertandingan-seni`), validated exactly as before.
 */
export function useSeniLive(options: UseSeniLiveOptions): UseSeniLiveResult {
  const initial = useMemo(() => {
    const parsed = seniLivePayloadSchema.safeParse(options.initialPayload)
    return parsed.success ? parsed.data : null
  }, [options.initialPayload])

  const [payload, setPayload] = useState<SeniLivePayload | null>(initial)

  useEffect(() => {
    setPayload(initial)
  }, [initial])

  const { emit, connected, timer, error, clearError } = useSeniSocket({
    tipe: options.tipe,
    pertandinganId: options.pertandinganId,
    name: options.name,
    role: options.role,
    judgeNo: options.judgeNo,
    enabled: options.enabled,
    onPayload: setPayload,
  })

  return { payload, connected, emit, timer, error, clearError }
}

/* ------------------------------------------------------------------------- */
/* Count-up clock (easytimer `countdown:false` replacement)                  */
/* ------------------------------------------------------------------------- */

export interface SeniClock {
  seconds: number
  formatted: string
  running: boolean
  /** Resume from the displayed value. */
  start: () => void
  /** Freeze and return the elapsed whole seconds. */
  pause: () => number
  /** Zero and stop. */
  reset: () => void
  /** Jump to a value and stop (remote `stop`/`set`). */
  setSeconds: (seconds: number) => void
}

/** `mm:ss`, the exact substring(3) shape of `easytimer.getTimeValues()`. */
export function formatClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/**
 * Count-up clock for the seni screens (easytimer `countdown:false` replacement).
 *
 * Pass the live hook's `timer` as the second argument: when a server timer
 * frame exists it is authoritative (`startedAt`/`durationSeconds`/`running`,
 * count-up mode) and `seconds`/`formatted`/`running` derive from it, re-anchored
 * on every frame while the v2 hook ticks at 100 ms. Before the first frame — or
 * on a screen without a socket — the local `performance.now` stopwatch keeps
 * the legacy behaviour, and the control methods act on that fallback only
 * (with a server timer the emitted command + broadcast is the source of truth,
 * never an optimistic local jump).
 */
export function useSeniClock(
  initialSeconds = 0,
  timer: LiveTimerView | null = null,
): SeniClock {
  const [seconds, setSeconds] = useState(initialSeconds)
  const [running, setRunning] = useState(false)
  const baseRef = useRef(initialSeconds)
  const startedAtRef = useRef(0)
  const runningRef = useRef(false)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  /** A server timer frame exists: it wins over the local fallback. */
  const anchored = timer !== null && timer.timer !== null

  const clear = useCallback(() => {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }
  }, [])

  const tick = useCallback(() => {
    const elapsed = Math.floor((performance.now() - startedAtRef.current) / 1000)
    setSeconds(baseRef.current + Math.max(0, elapsed))
  }, [])

  // The server clock is authoritative: stop the fallback ticker as soon as the
  // first timer frame lands (the v2 hook re-anchors it every 100 ms).
  useEffect(() => {
    if (!anchored) return
    clear()
    if (runningRef.current) {
      runningRef.current = false
      setRunning(false)
    }
  }, [anchored, clear])

  const start = useCallback(() => {
    // With a server timer the emitted `timer:start` + broadcast is the truth.
    if (anchored || runningRef.current) return
    startedAtRef.current = performance.now()
    runningRef.current = true
    setRunning(true)
    clear()
    intervalRef.current = setInterval(tick, 100)
  }, [anchored, clear, tick])

  const pause = useCallback((): number => {
    if (anchored && timer !== null) return timer.seconds
    // PAUSE before START (or twice in a row) must not jump to a bogus elapsed
    // value derived from the uninitialised `performance.now()` origin.
    if (!runningRef.current) {
      setSeconds(baseRef.current)
      return baseRef.current
    }
    const elapsed = Math.floor((performance.now() - startedAtRef.current) / 1000)
    const next = baseRef.current + Math.max(0, elapsed)
    baseRef.current = next
    runningRef.current = false
    clear()
    setRunning(false)
    setSeconds(next)
    return next
  }, [anchored, timer, clear])

  const reset = useCallback(() => {
    if (anchored) return
    clear()
    baseRef.current = 0
    runningRef.current = false
    setRunning(false)
    setSeconds(0)
  }, [anchored, clear])

  const setSecondsValue = useCallback(
    (value: number) => {
      if (anchored) return
      const safe = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
      clear()
      baseRef.current = safe
      runningRef.current = false
      setRunning(false)
      setSeconds(safe)
    },
    [anchored, clear],
  )

  useEffect(() => () => clear(), [clear])

  const displaySeconds = anchored && timer !== null ? timer.seconds : seconds
  const displayRunning = anchored && timer !== null ? timer.running : running

  return {
    seconds: displaySeconds,
    formatted: formatClock(displaySeconds),
    running: displayRunning,
    start,
    pause,
    reset,
    setSeconds: setSecondsValue,
  }
}

/* ------------------------------------------------------------------------- */
/* Juri slot                                                                  */
/* ------------------------------------------------------------------------- */

const JURI_SLOT_PREFIX = 'digisilat.seni.juri-slot'

/** Selected juri number 1..5, persisted per match (legacy lost it on refresh). */
export function useJuriSlot(pertandinganId: number | null): {
  nomorJuri: number | null
  setNomorJuri: (value: number | null) => void
} {
  const storageKey = pertandinganId === null ? null : `${JURI_SLOT_PREFIX}.${pertandinganId}`
  const readSlot = useCallback((key: string | null): number | null => {
    if (!key || typeof window === 'undefined') return null
    try {
      const raw = window.sessionStorage.getItem(key)
      const parsed = raw === null ? NaN : Number.parseInt(raw, 10)
      return Number.isInteger(parsed) && parsed >= 1 && parsed <= 5 ? parsed : null
    } catch {
      return null
    }
  }, [])

  const [nomorJuri, setNomorJuriState] = useState<number | null>(() => readSlot(storageKey))

  // The match id (and therefore the storage key) is only known once the loader
  // answers, so re-read the persisted slot when it changes.
  useEffect(() => {
    setNomorJuriState(readSlot(storageKey))
  }, [storageKey, readSlot])

  const setNomorJuri = useCallback(
    (value: number | null) => {
      setNomorJuriState(value)
      if (!storageKey || typeof window === 'undefined') return
      try {
        if (value === null) window.sessionStorage.removeItem(storageKey)
        else window.sessionStorage.setItem(storageKey, String(value))
      } catch {
        // Private mode / disabled storage: the in-memory state still works.
      }
    },
    [storageKey],
  )

  return { nomorJuri, setNomorJuri }
}

/* ------------------------------------------------------------------------- */
/* Mutations / actions                                                        */
/* ------------------------------------------------------------------------- */

/** `SeniController.mulaiPertandingan` — start (`status` absent) or stop. */
export async function mulaiPertandinganSeni(fields: {
  id: number
  tournamentId: number
  nomor_pool: string
  status?: string
}): Promise<void> {
  await apiWrite('/api/live/seni/start-stop', { method: 'POST', tournamentId: fields.tournamentId, schema: z.object({ data: z.object({ success: z.literal(true) }) }), body: { id: fields.id, nomor_pool: fields.nomor_pool, status: fields.status } })
}

/**
 * Publish "Pengumuman Skor": a direct socket emit, exactly like
 * `globals.js:214-219`. The server computes from the DB category, so the
 * handshake type is not part of the payload.
 */
export function publishSeniScore(emit: SeniEmit, pertandinganId: number | null): void {
  if (pertandinganId === null) return
  emit('seni-pengumuman-skor', { pertandinganId })
}

/**
 * Export the dewan sheet to PDF: the legacy hidden form posts the current URL
 * with `?for_printed=1` to `/pertandingan/export-pdf`.
 */
export async function exportSeniPdf(currentUrl: string): Promise<void> {
  await openScorePdf(currentUrl)
}

/** Truthy legacy `for_printed` query flag. */
export function isForPrinted(search: Record<string, unknown>): boolean {
  const value = search.for_printed
  if (Array.isArray(value)) return value.length > 0
  return typeof value === 'string' && value.length > 0
}

/**
 * `?for_printed=1` read straight from `location.search`.
 *
 * TanStack Router only exposes search params a route declares via
 * `validateSearch`; the live routes declare none, and the print URL is a plain
 * HTTP query added by the PDF exporter (`printed_url = url?for_printed=1`), so
 * `useSearch` alone would miss it and leave the action buttons/socket on.
 */
export function isForPrintedLocation(): boolean {
  if (typeof window === 'undefined') return false
  const value = new URLSearchParams(window.location.search).get('for_printed')
  return typeof value === 'string' && value.length > 0
}

/* ------------------------------------------------------------------------- */
/* Pure scoring projections (mirror src/domain/payloads/seni.ts)              */
/* ------------------------------------------------------------------------- */

import {
  isGandaJuri,
  isTunggalReguJuri,
  type SeniJuri,
  type SeniJuriGanda,
  type SeniJuriTunggalRegu,
} from '@shared/live-seni'

export { isGandaJuri, isTunggalReguJuri }

/** `base + Σ pengurangan` for one jurus. */
export function nilaiJurus(juri: SeniJuriTunggalRegu, nomorJurus: number | string): number {
  const base = juri.daftarNilai.find(
    (entry) => String(entry.nomorJurus) === String(nomorJurus),
  )?.jumlahNilai
  if (base === undefined) return 0
  const penalties = juri.pengurangan
    .filter((entry) => String(entry.nomorJurus) === String(nomorJurus))
    .reduce((sum, entry) => sum + Number(entry.nilai), 0)
  return base + penalties
}

export function totalNilaiJurus(juri: SeniJuriTunggalRegu): number {
  return juri.daftarNilai.reduce((sum, entry) => sum + nilaiJurus(juri, entry.nomorJurus), 0)
}

export function totalNilaiHukuman(juri: SeniJuriTunggalRegu): number {
  return (juri.hukuman ?? []).reduce((sum, entry) => sum + Number(entry.nilai), 0)
}

/** Tunggal/regu total: kebenaran + hukuman + kemantapan. */
export function totalNilaiTunggalRegu(juri: SeniJuriTunggalRegu): number {
  return totalNilaiJurus(juri) + totalNilaiHukuman(juri) + (juri.kemantapan ?? 0)
}

const GANDA_PENALTY_KEYS = [
  'keluar-garis',
  'senjata-jatuh',
  'senjata-tidak-jatuh',
  'senjata-diluar-arena',
  'senjata-tidak-sesuai',
  'w-5',
  'w-10',
] as const

/** Weighted ganda penalties: every counter ×5, `w-10` ×10. */
export function hitungNilaiHukumanGanda(juri: SeniJuriGanda): number {
  return GANDA_PENALTY_KEYS.reduce((sum, key) => {
    const count = juri.nilaiHukuman?.[key] ?? 0
    return sum + count * (key === 'w-10' ? 10 : 5)
  }, 0)
}

/** Ganda display string: `"-"+sum` or `0` (legacy display-only negative). */
export function nilaiHukumanGandaLabel(juri: SeniJuriGanda): string {
  const total = hitungNilaiHukumanGanda(juri)
  return total === 0 ? '0' : `-${total}`
}

/** Ganda total: serang + kemantapan + penghayatan − weighted penalties. */
export function totalNilaiGanda(juri: SeniJuriGanda): number {
  return (
    juri.nilaiSerangBela +
    juri.nilaiKemantapan +
    juri.nilaiPenghayatan -
    hitungNilaiHukumanGanda(juri)
  )
}

/** Total for either juror tree. */
export function totalNilaiJuri(juri: SeniJuri): number {
  if (isTunggalReguJuri(juri)) return totalNilaiTunggalRegu(juri)
  if (isGandaJuri(juri)) return totalNilaiGanda(juri)
  return 0
}

/** Judge numbers present in the payload, ascending (the server always sends 1..5). */
export function juriNumbers(payload: SeniLivePayload | null): number[] {
  if (!payload?.dewanJuri) return []
  return Object.keys(payload.dewanJuri)
    .map((key) => Number(key))
    .filter((value) => Number.isInteger(value))
    .sort((a, b) => a - b)
}

/** One judge's tree, or `null`. */
export function getJuri(payload: SeniLivePayload | null, nomorJuri: number | null): SeniJuri | null {
  if (!payload?.dewanJuri || nomorJuri === null) return null
  return payload.dewanJuri[String(nomorJuri)] ?? null
}

/** Is any judge disqualified? (tunggal/regu displays blank every column.) */
export function anyDiskualifikasi(payload: SeniLivePayload | null): boolean {
  if (!payload?.dewanJuri) return false
  return Object.values(payload.dewanJuri).some((juri) => juri.diskualifikasi === true)
}
