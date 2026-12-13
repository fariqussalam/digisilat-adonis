import { ALASAN_KEMENANGAN_LABEL } from '../../shared/live'
import type { Db } from '../db/client'
import { db as appDb } from '../db/client'
import { findKelas, findPertandingan, listTandingPenilaian } from '../db/repos'
import { bracketResolver, loadMatches } from './bracket'
import type { Pertandingan, TandingPenilaian } from '../db/schema'
import { kelasSnapshot, pesilatSnapshot } from '../db/snapshots'
import type { KelasSnapshot, KontingenSnapshot, PesilatSnapshot } from '../db/snapshots'

export { kelasSnapshot, pesilatSnapshot }
export type { KelasSnapshot, KontingenSnapshot, PesilatSnapshot }

interface NilaiPayload {
  sudut: 'merah' | 'biru'
  ronde: number
  indikator?: '+' | '-'
  nilai: number
  nilaiString?: number | string
}

interface DewanJuriEntry {
  nama: string
  nomorJuri: number
  penilaian: NilaiPayload[]
}

export interface TandingPayload {
  id: number
  ronde: number
  merah: PesilatSnapshot | { isBye: true } | null
  biru: PesilatSnapshot | { isBye: true } | null
  kelas: KelasSnapshot | null
  pemenang: 'MERAH' | 'BIRU' | '-'
  dewanJuri: Record<string, DewanJuriEntry>
  nomor_partai: number | null
  alasan_kemenangan?: string
  skor_merah?: number
  skor_biru?: number
  updated_at?: string
  hasil_seri?: unknown
}

function nilaiPayload(row: TandingPenilaian): NilaiPayload {
  const entry: NilaiPayload = {
    sudut: row.sudut,
    ronde: row.ronde,
    nilai: row.nilai,
  }
  if (row.indikator !== null && row.indikator !== undefined) entry.indikator = row.indikator
  if (row.nilai_string !== null && row.nilai_string !== undefined) {
    try {
      entry.nilaiString = JSON.parse(row.nilai_string) as number | string
    } catch {
      entry.nilaiString = row.nilai_string
    }
  }
  return entry
}

export function buildDewanJuri(
  rows: TandingPenilaian[],
  judges: number = 5,
): Record<string, DewanJuriEntry> {
  const out: Record<string, DewanJuriEntry> = {}
  for (let juri = 1; juri <= judges; juri++) {
    out[String(juri)] = {
      nama: '',
      nomorJuri: juri,
      penilaian: rows.filter((row) => row.juri_no === juri).map(nilaiPayload),
    }
  }
  return out
}

export function tandingPayload(pertandinganId: number, database: Db = appDb()): TandingPayload | null {
  const match = findPertandingan(pertandinganId, database)
  if (!match) return null
  return tandingPayloadForMatch(match, database)
}

export function tandingPayloadForMatch(match: Pertandingan, database: Db = appDb()): TandingPayload {
  const matches = loadMatches(database, match.tournament_id, match.kelas_id)
  const [merah, biru] = bracketResolver(matches).sides(matches.find((row) => row.id === match.id)!)
  const participants = { merah, biru }
  const kelasRow = findKelas(match.kelas_id, database)
  const rows = listTandingPenilaian(match.id, undefined, database)

  const snapshot = (peserta: typeof participants.merah) => {
    if (!peserta) return null
    if ('isBye' in peserta) return { isBye: true } as const
    return pesilatSnapshot(peserta)
  }
  const payload: TandingPayload = {
    id: match.id,
    ronde: match.skor_ronde,
    merah: snapshot(participants.merah),
    biru: snapshot(participants.biru),
    kelas: kelasSnapshot(kelasRow),
    pemenang: (match.pemenang ?? '-') as TandingPayload['pemenang'],
    dewanJuri: buildDewanJuri(rows),
    nomor_partai: match.nomor_partai,
  }

  if (match.alasan_kemenangan) payload.alasan_kemenangan = ALASAN_KEMENANGAN_LABEL[match.alasan_kemenangan]
  if (match.skor_merah) payload.skor_merah = match.skor_merah
  if (match.skor_biru) payload.skor_biru = match.skor_biru
  if (match.updated_at) payload.updated_at = match.updated_at
  if (match.hasil_seri !== null && match.hasil_seri !== undefined) {
    try {
      payload.hasil_seri = JSON.parse(match.hasil_seri)
    } catch {
      payload.hasil_seri = match.hasil_seri
    }
  }
  return payload
}
