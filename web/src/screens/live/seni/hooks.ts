import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  seniLivePayloadSchema,
  type SeniHalamanRole,
  type SeniLivePayload,
  type SeniTimerCommand,
  type SeniTipe,
} from '@shared/live-seni'
import type { LiveRole } from '@shared/realtime'
import { useLiveMatch, type LiveClientError, type LiveTimerView } from '../../../lib/live'
import { api, unwrap } from '../../../lib/eden'
import { useTid } from '../../../lib/tournament'

interface SeniClientToServerEvents {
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

type SeniPayloadOf<E extends keyof SeniClientToServerEvents> = Parameters<
  SeniClientToServerEvents[E]
>[0]

export type SeniEmit = <E extends keyof SeniClientToServerEvents>(
  event: E,
  payload: Parameters<SeniClientToServerEvents[E]>[0],
) => void

export function useSeniPoolQuery(nomorPool: string) {
  const tid = useTid()
  return useQuery({
    queryKey: ['seni', tid, 'pool', nomorPool],
    queryFn: ({ signal }) =>
      unwrap(api.turnamen({ tid }).live.seni.pools({ nomor: nomorPool }).get({ fetch: { signal } })),
    retry: false,
  })
}

export function useSeniHalamanQuery(
  nomorPool: string,
  halaman: SeniHalamanRole,
  forPrinted: boolean,
) {
  const tid = useTid()
  return useQuery({
    queryKey: ['seni', tid, 'halaman', nomorPool, halaman, forPrinted],
    queryFn: ({ signal }) =>
      unwrap(
        api.turnamen({ tid }).live.seni.pools({ nomor: nomorPool })({ halaman }).get({
          query: forPrinted ? { for_printed: '1' } : undefined,
          fetch: { signal },
        }),
      ),
    retry: false,
  })
}

type SeniRoomType = SeniTipe | 'seni'

function normalizeJudgeNo(value: number | null | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined
  return value >= 1 && value <= 5 ? value : undefined
}

interface UseSeniSocketOptions {
  tipe: SeniRoomType
  pertandinganId: number | null
  name: string
  role: LiveRole
  judgeNo?: number | null
  enabled?: boolean
  requestData?: boolean
  onPayload?: (payload: SeniLivePayload) => void
}

interface UseSeniSocketResult {
  emit: SeniEmit
  connected: boolean
  timer: LiveTimerView
  error: LiveClientError | null
  clearError: () => void
}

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

interface UseSeniLiveOptions {
  tipe: SeniRoomType
  pertandinganId: number | null
  name: string
  role: LiveRole
  judgeNo?: number | null
  initialPayload?: unknown
  enabled?: boolean
  requestData?: boolean
}

interface UseSeniLiveResult {
  payload: SeniLivePayload | null
  connected: boolean
  emit: SeniEmit
  timer: LiveTimerView
  error: LiveClientError | null
  clearError: () => void
}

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

interface SeniClock {
  seconds: number
  formatted: string
  running: boolean
  start: () => void
  pause: () => number
  reset: () => void
  setSeconds: (seconds: number) => void
}

function formatClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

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

const JURI_SLOT_PREFIX = 'digisilat.seni.juri-slot'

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

export async function mulaiPertandinganSeni(
  tournamentId: number,
  fields: { id: number; nomor_pool: string; status?: 'BELUM_DIMULAI' },
): Promise<void> {
  await unwrap(
    api.turnamen({ tid: tournamentId }).live.seni['start-stop'].post({
      id: fields.id,
      nomor_pool: fields.nomor_pool,
      status: fields.status,
    }),
  )
}

export function publishSeniScore(emit: SeniEmit, pertandinganId: number | null): void {
  if (pertandinganId === null) return
  emit('seni-pengumuman-skor', { pertandinganId })
}

export function isForPrinted(search: Record<string, unknown>): boolean {
  const value = search.for_printed
  if (Array.isArray(value)) return value.length > 0
  return typeof value === 'string' && value.length > 0
}

export function isForPrintedLocation(): boolean {
  if (typeof window === 'undefined') return false
  const value = new URLSearchParams(window.location.search).get('for_printed')
  return typeof value === 'string' && value.length > 0
}

import {
  isGandaJuri,
  isTunggalReguJuri,
  type SeniJuri,
  type SeniJuriGanda,
  type SeniJuriTunggalRegu,
} from '@shared/live-seni'

export { isGandaJuri, isTunggalReguJuri }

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

export function hitungNilaiHukumanGanda(juri: SeniJuriGanda): number {
  return GANDA_PENALTY_KEYS.reduce((sum, key) => {
    const count = juri.nilaiHukuman?.[key] ?? 0
    return sum + count * (key === 'w-10' ? 10 : 5)
  }, 0)
}

export function nilaiHukumanGandaLabel(juri: SeniJuriGanda): string {
  const total = hitungNilaiHukumanGanda(juri)
  return total === 0 ? '0' : `-${total}`
}

export function totalNilaiGanda(juri: SeniJuriGanda): number {
  return (
    juri.nilaiSerangBela +
    juri.nilaiKemantapan +
    juri.nilaiPenghayatan -
    hitungNilaiHukumanGanda(juri)
  )
}

export function totalNilaiJuri(juri: SeniJuri): number {
  if (isTunggalReguJuri(juri)) return totalNilaiTunggalRegu(juri)
  if (isGandaJuri(juri)) return totalNilaiGanda(juri)
  return 0
}

export function getJuri(payload: SeniLivePayload | null, nomorJuri: number | null): SeniJuri | null {
  if (!payload?.dewanJuri || nomorJuri === null) return null
  return payload.dewanJuri[String(nomorJuri)] ?? null
}

export function anyDiskualifikasi(payload: SeniLivePayload | null): boolean {
  if (payload?.diskualifikasi) return true
  if (!payload?.dewanJuri) return false
  return Object.values(payload.dewanJuri).some((juri) => juri.diskualifikasi === true)
}
