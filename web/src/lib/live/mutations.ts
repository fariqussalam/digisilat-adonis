import { useCallback, useEffect, useRef, useState } from 'react'
import type { PertandinganId } from '@shared/live'
import { api, unwrap } from '../eden'
import { useTid } from '../tournament'

interface StartStopMatchInput {
  id: number | string
  nomorGelanggang: string | number
  status?: 'BELUM_DIMULAI'
  aktifId?: PertandinganId | null
}

interface UseMatchStartStopOptions {
  onRefresh?: (aktifId: PertandinganId | null) => void
  onDone?: () => void
}

export function useMatchStartStop(options: UseMatchStartStopOptions = {}) {
  const tid = useTid()
  const optionsRef = useRef(options)
  optionsRef.current = options

  return useCallback(async (input: StartStopMatchInput) => {
    await unwrap(
      api.turnamen({ tid }).live.tanding['start-stop'].post({
        id: Number(input.id),
        nomor_gelanggang: input.nomorGelanggang,
        status: input.status,
      }),
    )
    optionsRef.current.onRefresh?.(input.aktifId ?? null)
    optionsRef.current.onDone?.()
  }, [tid])
}

interface PengumumanPemenangFields {
  pertandingan_id: number | string
  sudut: string
  alasan_kemenangan: string
  poin_merah?: number | string
  poin_biru?: number | string
  pemenang_juri?: Record<number | string, string>
}

export async function submitPengumumanPemenang(tournamentId: number, fields: PengumumanPemenangFields) {
  await unwrap(
    api.turnamen({ tid: tournamentId }).live.tanding.announce.post({
      // The server coerces the id with `Number(...)`, so converting here sends the same value.
      // `sudut` is one of the four spellings the server's enum accepts; the select only offers those.
      pertandingan_id: Number(fields.pertandingan_id),
      sudut: fields.sudut as 'Merah' | 'Biru' | 'merah' | 'biru',
      alasan_kemenangan: fields.alasan_kemenangan, poin_merah: fields.poin_merah,
      poin_biru: fields.poin_biru, pemenang_juri: fields.pemenang_juri,
    }),
  )
}

export interface JuriSeri {
  nomor_juri: number
  nilai_merah: number
  nilai_biru: number
  hukuman_merah: number
  hukuman_biru: number
}

export async function fetchNilaiSeri(tournamentId: number, pertandinganId: number | string): Promise<JuriSeri[]> {
  const { data, error, status } = await api
    .turnamen({ tid: tournamentId })
    .live.tanding.nilai({ id: encodeURIComponent(String(pertandinganId)) })
    .get()
  if (error !== null) throw new Error(`Gagal memuat nilai juri seri (HTTP ${status}).`)
  return data.data.juri_seri
}

const JURI_SLOT_NAMES = ['1', '2', '3', '4', '5'] as const

function isJuriSlot(value: unknown): value is string {
  return typeof value === 'string' && (JURI_SLOT_NAMES as readonly string[]).includes(value)
}

interface UseJuriSlotResult {
  nomorJuri: string | null
  select: (slot: string) => void
}

export function useJuriSlot(
  storageKey: string,
  queryNomorJuri?: string | null,
): UseJuriSlotResult {
  const [nomorJuri, setNomorJuri] = useState<string | null>(() => {
    if (isJuriSlot(queryNomorJuri)) return queryNomorJuri
    try {
      const stored = window.sessionStorage.getItem(storageKey)
      return isJuriSlot(stored) ? stored : null
    } catch {
      return null
    }
  })

  // The match ID arrives with the loader, after the first render. Read that
  // match's saved slot when its key changes so refresh restores the judge.
  useEffect(() => {
    if (isJuriSlot(queryNomorJuri)) {
      setNomorJuri(queryNomorJuri)
      return
    }
    try {
      const saved = window.sessionStorage.getItem(storageKey)
      setNomorJuri(isJuriSlot(saved) ? saved : null)
    } catch {
      setNomorJuri(null)
    }
  }, [storageKey, queryNomorJuri])

  const select = useCallback(
    (slot: string) => {
      if (!isJuriSlot(slot)) return
      setNomorJuri(slot)
      try {
        window.sessionStorage.setItem(storageKey, slot)
      } catch {
        // Private mode / storage disabled: the in-memory slot still works.
      }
    },
    [storageKey],
  )

  return { nomorJuri, select }
}
