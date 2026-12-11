/**
 * Self-contained live hooks for the seni screens.
 *
 * The shared `web/src/lib/live/**` hooks belong to the tanding workstream, so
 * this module is deliberately standalone: one socket.io-client connection per
 * screen, a payload reducer (`useSeniLive`), a drift-corrected count-up clock
 * (`useClock`) and the screen-loader queries. Wire types come from
 * `@shared/live-seni` (never from the Bun realtime module).
 *
 * Socket contract preserved exactly:
 *
 * - handshake `io({query:{type,name,pertandinganId}})`; the server derives the
 *   room `<type>-<pertandinganId>`;
 * - every screen re-emits `get-data-pertandingan-seni` on `connect` (dewan,
 *   display, juri; the timer only speaks `timer-command`);
 * - the global `refresh` event reloads the page (legacy `globals.js`);
 * - seni timer commands: `start`/`reset` carry no countdown, `stop` carries the
 *   elapsed seconds and `set` carries the target (unlike tanding).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { io, type Socket } from 'socket.io-client'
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
import { fetchScreen } from '../../../api'
import { postLegacyJson, submitLegacyForm } from '../../../lib/mutations'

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

export interface SeniServerToClientEvents {
  'data-pertandingan-seni': (payload: unknown) => void
  'timer-command': (payload: SeniTimerCommand) => void
  refresh: () => void
}

export type SeniSocket = Socket<SeniServerToClientEvents, SeniClientToServerEvents>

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
 * Read-only pool schedule. Owned by pages-jadwal (`src/api/screens/jadwal.ts`);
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
/* Socket                                                                     */
/* ------------------------------------------------------------------------- */

/** Handshake room types this workstream opens (`seni` is the admin page room). */
export type SeniRoomType = SeniTipe | 'seni'

export interface UseSeniSocketOptions {
  tipe: SeniRoomType
  pertandinganId: number | null
  name: string
  enabled?: boolean
  /** Emit `get-data-pertandingan-seni` on connect (dewan/display/juri). */
  requestData?: boolean
  onPayload?: (payload: SeniLivePayload) => void
  onTimerCommand?: (payload: SeniTimerCommand) => void
}

/**
 * One socket per screen, opened with the legacy handshake query. The handlers
 * are stored in refs so a re-render never reconnects. `refresh` reloads the
 * page — the legacy global handler did exactly that.
 */
export function useSeniSocket(options: UseSeniSocketOptions): {
  emit: SeniEmit
  connected: boolean
} {
  const { tipe, pertandinganId, name, enabled = true, requestData = true } = options
  const socketRef = useRef<SeniSocket | null>(null)
  /** Emits issued before the effect created the socket (fast operator clicks). */
  const pendingRef = useRef<Array<[keyof SeniClientToServerEvents, unknown]>>([])
  const [connected, setConnected] = useState(false)

  const payloadHandler = useRef(options.onPayload)
  payloadHandler.current = options.onPayload
  const timerHandler = useRef(options.onTimerCommand)
  timerHandler.current = options.onTimerCommand

  useEffect(() => {
    if (!enabled || pertandinganId === null) return

    const socket = io({
      query: {
        type: tipe,
        name,
        pertandinganId: String(pertandinganId),
      },
    }) as SeniSocket
    socketRef.current = socket
    const queued = pendingRef.current
    pendingRef.current = []
    for (const [event, payload] of queued) {
      ;(socket as unknown as { emit: (name: string, data: unknown) => boolean }).emit(event, payload)
    }

    const onConnect = () => {
      setConnected(true)
      if (requestData) socket.emit('get-data-pertandingan-seni', { pertandinganId: pertandinganId })
    }
    const onDisconnect = () => setConnected(false)
    const onPayload = (payload: unknown) => {
      const parsed = seniLivePayloadSchema.safeParse(payload)
      if (parsed.success) payloadHandler.current?.(parsed.data)
    }
    const onTimerCommand = (payload: SeniTimerCommand) => {
      timerHandler.current?.(payload)
    }
    const onRefresh = () => window.location.reload()

    socket.on('connect', onConnect)
    socket.on('disconnect', onDisconnect)
    socket.on('data-pertandingan-seni', onPayload)
    socket.on('timer-command', onTimerCommand)
    socket.on('refresh', onRefresh)

    return () => {
      socket.removeAllListeners()
      socket.disconnect()
      if (socketRef.current === socket) socketRef.current = null
      setConnected(false)
    }
  }, [tipe, pertandinganId, name, enabled, requestData])

  const emit = useCallback<SeniEmit>((event, payload) => {
    const socket = socketRef.current
    if (!socket) {
      pendingRef.current.push([event, payload])
      return
    }
    // The typed map above mirrors src/realtime/contract.ts; the cast keeps the
    // generic socket.io `emit` overload happy with the union of payloads.
    ;(socket as unknown as { emit: (name: string, data: unknown) => boolean }).emit(event, payload)
  }, [])

  return { emit, connected }
}

export interface UseSeniLiveResult {
  payload: SeniLivePayload | null
  connected: boolean
  emit: SeniEmit
}

/**
 * Socket-driven payload state. The loader's `initialPayload` paints the first
 * frame (essential for `?for_printed=1`); later frames come from
 * `data-pertandingan-seni` only.
 */
export function useSeniLive(options: {
  tipe: SeniRoomType
  pertandinganId: number | null
  name: string
  initialPayload?: unknown
  enabled?: boolean
  requestData?: boolean
  onTimerCommand?: (payload: SeniTimerCommand) => void
}): UseSeniLiveResult {
  const initial = useMemo(() => {
    const parsed = seniLivePayloadSchema.safeParse(options.initialPayload)
    return parsed.success ? parsed.data : null
  }, [options.initialPayload])

  const [payload, setPayload] = useState<SeniLivePayload | null>(initial)

  useEffect(() => {
    setPayload(initial)
  }, [initial])

  const { emit, connected } = useSeniSocket({
    tipe: options.tipe,
    pertandinganId: options.pertandinganId,
    name: options.name,
    enabled: options.enabled,
    requestData: options.requestData,
    onPayload: setPayload,
    onTimerCommand: options.onTimerCommand,
  })

  return { payload, connected, emit }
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
 * Count-up stopwatch with `performance.now` drift correction (100 ms tick, the
 * legacy tenths precision but only whole seconds are displayed/persisted).
 */
export function useSeniClock(initialSeconds = 0): SeniClock {
  const [seconds, setSeconds] = useState(initialSeconds)
  const [running, setRunning] = useState(false)
  const baseRef = useRef(initialSeconds)
  const startedAtRef = useRef(0)
  const runningRef = useRef(false)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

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

  const start = useCallback(() => {
    if (runningRef.current) return
    startedAtRef.current = performance.now()
    runningRef.current = true
    setRunning(true)
    clear()
    intervalRef.current = setInterval(tick, 100)
  }, [clear, tick])

  const pause = useCallback(() => {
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
  }, [clear])

  const reset = useCallback(() => {
    clear()
    baseRef.current = 0
    runningRef.current = false
    setRunning(false)
    setSeconds(0)
  }, [clear])

  const setSecondsValue = useCallback(
    (value: number) => {
      const safe = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
      clear()
      baseRef.current = safe
      runningRef.current = false
      setRunning(false)
      setSeconds(safe)
    },
    [clear],
  )

  useEffect(() => () => clear(), [clear])

  return {
    seconds,
    formatted: formatClock(seconds),
    running,
    start,
    pause,
    reset,
    setSeconds: setSecondsValue,
  }
}

/**
 * Apply the remote `timer-command` relay on a display screen.
 *
 * Legacy semantics: `start` resumes from the current value; `stop` re-seeds
 * from the payload's `countdown` (elapsed seconds) and stops; `reset` zeroes;
 * `set` jumps to `countdown` and stops.
 */
export function applyTimerCommand(clock: SeniClock, command: SeniTimerCommand): void {
  const countdown = Number(command.countdown)
  switch (String(command.command)) {
    case 'start':
      clock.start()
      break
    case 'stop':
      clock.setSeconds(Number.isFinite(countdown) ? countdown : 0)
      break
    case 'reset':
      clock.reset()
      break
    case 'set':
      clock.setSeconds(Number.isFinite(countdown) ? countdown : 0)
      break
    default:
      break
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
  nomor_pool: string
  status?: string
}): Promise<void> {
  await postLegacyJson('/seni/jadwal/mulai-pertandingan', fields)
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
  await submitLegacyForm('/pertandingan/export-pdf', {
    printed_url: `${currentUrl}?for_printed=1`,
  })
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
