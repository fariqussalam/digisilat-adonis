import type { Db } from '../db/client'
import { db as appDb } from '../db/client'
import {
  findKategoriSeni,
  findPertandinganSeni,
  findPesilatSeniWithRelations,
  listSeniPenilaian,
} from '../db/repos'
import type { KategoriSeni, PertandinganSeni, SeniPenilaian } from '../db/schema'
import type { KontingenSnapshot } from './tanding-payload'

interface KategoriSnapshot {
  id: number
  created_at: string | null
  updated_at: string | null
  nama: string
  tournament_id: number | null
  jenis: 'TUNGGAL' | 'GANDA' | 'REGU' | null
}

interface PesilatSeniSnapshot {
  id: number
  created_at: string | null
  updated_at: string | null
  kategori_seni_id: number
  kontingen_id: number | null
  tournament_id: number
  nama: string | null
  kategori_seni: KategoriSnapshot | null
  kontingen: KontingenSnapshot | null
}

interface JurusNilai {
  nomorJurus: number
  jumlahNilai: number
}

interface PenguranganEntry {
  nomorJurus: number
  nilai: number
}

interface HukumanEntry {
  kategori: string
  nilai: number
}

export const GANDA_HUKUMAN_KEYS = [
  'keluar-garis',
  'senjata-jatuh',
  'senjata-tidak-jatuh',
  'senjata-diluar-arena',
  'senjata-tidak-sesuai',
  'w-5',
  'w-10',
] as const

type GandaHukuman = Record<(typeof GANDA_HUKUMAN_KEYS)[number], number>

export interface SeniJuriTunggalRegu {
  nama: string
  nomorJuri: number
  daftarNilai: JurusNilai[]
  pengurangan: PenguranganEntry[]
  hukuman: HukumanEntry[]
  kemantapan: number
  diskualifikasi?: boolean
}

export interface SeniJuriGanda {
  nama: string
  nomorJuri: number
  nilaiHukuman: GandaHukuman
  nilaiSerangBela: number
  nilaiKemantapan: number
  nilaiPenghayatan: number
}

export type SeniJuri = SeniJuriTunggalRegu | SeniJuriGanda

export interface SeniSkorAkhir {
  juriTeratas: SeniJuri
  juriTerendah: SeniJuri
  totalNilai: number
  nilaiTeratas: number
  nilaiTerendah: number
}

export interface SeniPayload {
  id?: number
  nomor_pool?: number | null
  nomor_penampil?: string | null
  pesilat: PesilatSeniSnapshot | null
  kategori: KategoriSnapshot | null
  tanggal_pertandingan?: string | null
  skor_akhir?: SeniSkorAkhir | null
  diskualifikasi?: number
  dewanJuri?: Record<string, SeniJuri>
}

const TUNGGAL_NILAI = [7, 6, 5, 7, 6, 8, 11, 7, 6, 12, 6, 5, 5, 9] as const
const REGU_NILAI = [9, 9, 10, 9, 7, 8, 9, 11, 9, 4, 8, 7] as const

export function daftarNilaiTunggal(): JurusNilai[] {
  return TUNGGAL_NILAI.map((jumlahNilai, index) => ({ nomorJurus: index + 1, jumlahNilai }))
}

export function daftarNilaiRegu(): JurusNilai[] {
  return REGU_NILAI.map((jumlahNilai, index) => ({ nomorJurus: index + 1, jumlahNilai }))
}

function kategoriSnapshot(row: KategoriSeni | null | undefined): KategoriSnapshot | null {
  if (!row) return null
  return {
    id: row.id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    nama: row.nama,
    tournament_id: row.tournament_id,
    jenis: row.jenis,
  }
}

function pesilatSeniSnapshot(
  id: number,
  database: Db = appDb(),
): PesilatSeniSnapshot | null {
  const row = findPesilatSeniWithRelations(id, database)
  if (!row) return null
  const kontingen = row.kontingen
  const kontingenTournamentId: number | null = kontingen?.tournament_id ?? null
  return {
    id: row.id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    kategori_seni_id: row.kategori_seni_id,
    kontingen_id: row.kontingen_id,
    tournament_id: row.tournament_id,
    nama: row.nama,
    kategori_seni: kategoriSnapshot(row.kategori_seni),
    kontingen: kontingen
      ? {
          id: kontingen.id,
          created_at: kontingen.created_at,
          updated_at: kontingen.updated_at,
          nama: kontingen.nama,
          tournament_id: kontingenTournamentId,
        }
      : null,
  }
}

function tipeSeni(
  kategori: { jenis?: string | null; nama?: string | null } | null | undefined,
): 'tunggal' | 'ganda' | 'regu' {
  if (kategori) {
    const haystack = String(kategori.nama ?? '').toLowerCase()
    if (haystack.includes('tunggal')) return 'tunggal'
    if (kategori.jenis === 'TUNGGAL') return 'tunggal'
    if (kategori.jenis === 'GANDA') return 'ganda'
    if (kategori.jenis === 'REGU') return 'regu'
  }
  return 'ganda'
}

function byPosisi<T extends { posisi: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.posisi - b.posisi)
}

function buildSeniDewanJuri(
  rows: SeniPenilaian[],
  jenis: 'tunggal' | 'ganda' | 'regu',
  judges: number = 5,
): Record<string, SeniJuri> {
  const out: Record<string, SeniJuri> = {}
  for (let juri = 1; juri <= judges; juri++) {
    const own = rows.filter((row) => row.juri_no === juri)
    if (jenis === 'ganda') {
      const nilaiHukuman = Object.fromEntries(GANDA_HUKUMAN_KEYS.map((key) => [key, 0])) as GandaHukuman
      for (const row of own) {
        if (row.kind === 'ganda_hukuman' && row.component && row.component in nilaiHukuman) {
          nilaiHukuman[row.component as (typeof GANDA_HUKUMAN_KEYS)[number]] = row.value
        }
      }
      const component = (name: string) =>
        own.find((row) => row.kind === 'ganda_nilai' && row.component === name)?.value ?? 0
      out[String(juri)] = {
        nama: '',
        nomorJuri: juri,
        nilaiHukuman,
        nilaiSerangBela: component('serang_bela'),
        nilaiKemantapan: component('kemantapan'),
        nilaiPenghayatan: component('penghayatan'),
      }
      continue
    }

    const storedDaftar = byPosisi(own.filter((row) => row.kind === 'daftar_nilai'))
    const daftarNilai: JurusNilai[] =
      storedDaftar.length > 0
        ? storedDaftar.map((row) => ({ nomorJurus: Number(row.component), jumlahNilai: row.value }))
        : jenis === 'tunggal'
          ? daftarNilaiTunggal()
          : daftarNilaiRegu()

    const entry: SeniJuriTunggalRegu = {
      nama: '',
      nomorJuri: juri,
      daftarNilai,
      pengurangan: byPosisi(own.filter((row) => row.kind === 'pengurangan')).map((row) => ({
        nomorJurus: Number(row.component),
        nilai: row.value,
      })),
      hukuman: byPosisi(own.filter((row) => row.kind === 'hukuman')).map((row) => ({
        kategori: String(row.component ?? ''),
        nilai: row.value,
      })),
      kemantapan: own.find((row) => row.kind === 'kemantapan')?.value ?? 0,
    }
    if (own.some((row) => row.kind === 'diskualifikasi')) entry.diskualifikasi = true
    out[String(juri)] = entry
  }
  return out
}

export function totalNilaiJuri(juri: SeniJuri, jenis?: 'tunggal' | 'ganda' | 'regu'): number {
  if ('daftarNilai' in juri) {
    // base + pengurangan per jurus, summed; then sanctions + kemantapan.
    const pengurangan = juri.pengurangan ?? []
    const totalJurus = juri.daftarNilai.reduce((total, jurus) => {
      const penalties = pengurangan
        .filter((entry) => Number(entry.nomorJurus) === Number(jurus.nomorJurus))
        .reduce((sum, entry) => sum + entry.nilai, 0)
      return total + jurus.jumlahNilai + penalties
    }, 0)
    const totalHukuman = (juri.hukuman ?? []).reduce((sum, entry) => sum + entry.nilai, 0)
    return totalJurus + totalHukuman + (juri.kemantapan ?? 0)
  }
  const penalty = GANDA_HUKUMAN_KEYS.reduce((sum, key) => {
    const count = juri.nilaiHukuman?.[key] ?? 0
    return sum + count * (key === 'w-10' ? 10 : 5)
  }, 0)
  return juri.nilaiSerangBela + juri.nilaiKemantapan + juri.nilaiPenghayatan - penalty
}

function juriMax(dewanJuri: Record<string, SeniJuri>, jenis: 'tunggal' | 'ganda' | 'regu'): SeniJuri {
  const totals = Object.keys(dewanJuri)
    .sort()
    .map((key) => totalNilaiJuri(dewanJuri[key]!, jenis))
  const max = Math.max(...totals)
  for (const key of Object.keys(dewanJuri).sort()) {
    if (totalNilaiJuri(dewanJuri[key]!, jenis) === max) return dewanJuri[key]!
  }
  throw new Error('seni payload has no jurors')
}

function juriMin(
  excluded: SeniJuri,
  dewanJuri: Record<string, SeniJuri>,
  jenis: 'tunggal' | 'ganda' | 'regu',
): SeniJuri {
  const totals = Object.keys(dewanJuri)
    .sort()
    .map((key) => totalNilaiJuri(dewanJuri[key]!, jenis))
  const min = Math.min(...totals)
  for (const key of Object.keys(dewanJuri).sort()) {
    const candidate = dewanJuri[key]!
    if (candidate.nomorJuri === excluded.nomorJuri) continue
    if (totalNilaiJuri(candidate, jenis) === min) return candidate
  }
  throw new Error('seni payload has fewer than two jurors')
}

export function hitungSkorSeni(
  dewanJuri: Record<string, SeniJuri>,
  jenis: 'tunggal' | 'ganda' | 'regu',
): SeniSkorAkhir {
  const top = juriMax(dewanJuri, jenis)
  const bottom = juriMin(top, dewanJuri, jenis)
  let total = 0
  for (const key of Object.keys(dewanJuri)) total += totalNilaiJuri(dewanJuri[key]!, jenis)
  const nilaiTeratas = totalNilaiJuri(top, jenis)
  const nilaiTerendah = totalNilaiJuri(bottom, jenis)
  return {
    juriTeratas: top,
    juriTerendah: bottom,
    totalNilai: total - nilaiTeratas - nilaiTerendah,
    nilaiTeratas,
    nilaiTerendah,
  }
}

export function seniPayload(pertandinganSeniId: number, database: Db = appDb()): SeniPayload | null {
  const match = findPertandinganSeni(pertandinganSeniId, database)
  if (!match) return null
  return seniPayloadForMatch(match, database)
}

export function seniPayloadForMatch(match: PertandinganSeni, database: Db = appDb()): SeniPayload {
  const kategoriRow = findKategoriSeni(match.kategori_id, database)
  const pesilat = pesilatSeniSnapshot(match.pesilat_seni_id, database)
  const kategori = kategoriSnapshot(kategoriRow)

  if (!match.is_initialised) {
    return {
      pesilat,
      kategori,
      nomor_pool: match.nomor_pool,
      nomor_penampil: match.nomor_penampil,
      tanggal_pertandingan: match.tanggal_pertandingan,
    }
  }

  const jenis = tipeSeni(kategoriRow)
  const rows = listSeniPenilaian(match.id, undefined, database)
  const dewanJuri = buildSeniDewanJuri(rows, jenis)

  let skorAkhir: SeniSkorAkhir | null = null
  if (match.skor_akhir_detail) {
    try {
      skorAkhir = JSON.parse(match.skor_akhir_detail) as SeniSkorAkhir
    } catch {
      skorAkhir = null
    }
  } else if (match.skor_akhir !== null) {
    // Published scalar without the stored subtree: recompute deterministically
    // from the current juror rows (documented: stale published copies are not
    // trusted, the numbers are derived from the same source as the live UI).
    skorAkhir = hitungSkorSeni(dewanJuri, jenis)
  }

  return {
    id: match.id,
    nomor_pool: match.nomor_pool,
    nomor_penampil: match.nomor_penampil,
    pesilat,
    kategori,
    tanggal_pertandingan: match.tanggal_pertandingan,
    skor_akhir: skorAkhir,
    diskualifikasi: match.diskualifikasi,
    dewanJuri,
  }
}
