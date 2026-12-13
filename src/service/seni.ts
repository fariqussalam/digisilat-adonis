import { config } from '../config'
import { db as appDb, type Db } from '../db/client'
import {
  addSeniHukuman,
  addSeniPengurangan,
  clearSeniGandaHukuman,
  clearSeniHukuman,
  findKategoriSeni,
  findPertandinganSeni,
  incrementSeniGandaHukuman,
  listSeniPenilaian,
  publishSeniScore,
  replaceSeniPenilaian,
  setPertandinganSeniStatus,
  setSeniGandaNilai,
  setSeniJuriDiskualifikasi,
  setSeniKemantapan,
  updatePertandinganSeni,
} from '../db/repos'
import type { KategoriSeni, PertandinganSeni, Tournament } from '../db/schema'
import { seniHalamanScreenSchema, seniPoolScreenSchema, type SeniHalamanScreen, type SeniPoolScreen, type SeniScheduleRow, type SeniTournamentHeader } from '../../shared/live-seni'
import {
  GANDA_HUKUMAN_KEYS,
  daftarNilaiRegu,
  daftarNilaiTunggal,
  hitungSkorSeni,
  seniPayloadForMatch,
  type SeniJuri,
  type SeniJuriGanda,
  type SeniJuriTunggalRegu,
  type SeniPayload as DomainSeniPayload,
} from './seni-payload'
import type { SeniScheduleRow as DomainScheduleRow } from './schedule-seni'
import { ApiError } from '../http/errors'

const SENI_JUROR_COUNT = config.scoring.seniJurors

const SENI_HUKUMAN_KATEGORI = [
  'keluar-garis',
  'salah-pakaian',
  'mengeluarkan-suara',
  'senjata-lepas',
  'w-5',
  'w-10',
] as const

const SENI_HUKUMAN_KATEGORI_SET: ReadonlySet<string> = new Set(SENI_HUKUMAN_KATEGORI)

const GANDA_COMPONENT_BY_KATEGORI: Readonly<Record<string, 'serang_bela' | 'kemantapan' | 'penghayatan'>> = {
  'teknik-serang-bela': 'serang_bela',
  kekompakan: 'kemantapan',
  penghayatan: 'penghayatan',
}

const GANDA_HUKUMAN_KEY_SET: ReadonlySet<string> = new Set(GANDA_HUKUMAN_KEYS)

export type TipeSeni = 'tunggal' | 'ganda' | 'regu'

export function getTipeSeni(
  kategori: Pick<KategoriSeni, 'nama' | 'jenis'> | { nama?: string | null; jenis?: string | null } | null | undefined,
): TipeSeni {
  const jenis = String(kategori?.jenis ?? '')
    .trim()
    .toUpperCase()
  if (jenis === 'TUNGGAL') return 'tunggal'
  if (jenis === 'GANDA') return 'ganda'
  if (jenis === 'REGU') return 'regu'

  const nama = String(kategori?.nama ?? '').toLowerCase()
  if (nama.includes('tunggal')) return 'tunggal'
  if (nama.includes('ganda')) return 'ganda'
  if (nama.includes('regu')) return 'regu'

  return 'ganda'
}

function isTunggalReguJuri(juri: SeniJuri): juri is SeniJuriTunggalRegu {
  return Array.isArray((juri as SeniJuriTunggalRegu).daftarNilai)
}

function isGandaJuri(juri: SeniJuri): juri is SeniJuriGanda {
  const penalties = (juri as SeniJuriGanda).nilaiHukuman
  return typeof penalties === 'object' && penalties !== null
}

function isValidJuriNo(nomorJuri: number): boolean {
  return Number.isInteger(nomorJuri) && nomorJuri >= 1 && nomorJuri <= SENI_JUROR_COUNT
}

export function composeLivePayload(
  pertandinganSeniId: number,
  database: Db = appDb(),
): DomainSeniPayload | null {
  const match = findPertandinganSeni(pertandinganSeniId, database)
  if (!match) return null

  const payload = seniPayloadForMatch(match, database)
  if (payload.dewanJuri) {
    const disqualified = new Set(
      listSeniPenilaian(pertandinganSeniId, undefined, database)
        .filter((row) => row.kind === 'diskualifikasi')
        .map((row) => row.juri_no),
    )
    if (disqualified.size > 0) {
      payload.diskualifikasi = 1
      for (const juriNo of disqualified) {
        const juri = payload.dewanJuri[String(juriNo)]
        if (!juri || 'diskualifikasi' in juri) continue
        ;(juri as { diskualifikasi?: boolean }).diskualifikasi = true
      }
    }
  }
  return payload
}

export async function getSeniMatchData(
  pertandinganId: number,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  return composeLivePayload(pertandinganId, database)
}

function daftarNilaiEntries(jenis: 'tunggal' | 'regu') {
  const daftar = jenis === 'tunggal' ? daftarNilaiTunggal() : daftarNilaiRegu()
  return daftar.map((jurus, posisi) => ({
    kind: 'daftar_nilai' as const,
    component: String(jurus.nomorJurus),
    value: jurus.jumlahNilai,
    posisi,
  }))
}

export function initialiseSeniMatch(
  pertandinganSeniId: number,
  database: Db = appDb(),
): PertandinganSeni | null {
  const match = findPertandinganSeni(pertandinganSeniId, database)
  if (!match) return null
  if (match.is_initialised) return match

  const jenis = getTipeSeni(findKategoriSeni(match.kategori_id, database))

  database.transaction((tx) => {
    const txDb = tx as unknown as Db
    for (let juri = 1; juri <= SENI_JUROR_COUNT; juri++) {
      // Ganda has no jurus list; the composer synthesises the zero components and
      // the seven zero penalty counters from an empty row set.
      const entries = jenis === 'ganda' ? [] : daftarNilaiEntries(jenis)
      replaceSeniPenilaian(pertandinganSeniId, juri, entries, txDb)
    }
    updatePertandinganSeni(pertandinganSeniId, { is_initialised: 1, diskualifikasi: 0 }, txDb)
  })

  return findPertandinganSeni(pertandinganSeniId, database) ?? null
}

interface LiveContext {
  match: PertandinganSeni
  payload: DomainSeniPayload
  dewanJuri: Record<string, SeniJuri>
}

function liveContext(pertandinganId: number, database: Db): LiveContext | null {
  const match = findPertandinganSeni(pertandinganId, database)
  if (!match || !match.is_initialised) return null
  const payload = composeLivePayload(pertandinganId, database)
  if (!payload || !payload.dewanJuri) return null
  return { match, payload, dewanJuri: payload.dewanJuri }
}

export async function inputSkorPengurangan(
  pertandinganId: number,
  nomorJuri: number,
  nilai: { nomorJurus?: unknown; nilai?: unknown },
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri) || !nilai || nilai.nomorJurus === undefined) return null
  const nomorJurus = Number(nilai.nomorJurus)
  if (!Number.isFinite(nomorJurus)) return null

  const context = liveContext(pertandinganId, database)
  if (!context) return null

  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isTunggalReguJuri(juri)) return null

  const jurus = juri.daftarNilai.find((entry) => Number(entry.nomorJurus) === nomorJurus)
  if (!jurus) return null

  const pengurangan = (juri.pengurangan ?? [])
    .filter((entry) => Number(entry.nomorJurus) === nomorJurus)
    .reduce((sum, entry) => sum + Number(entry.nilai), 0)
  if (jurus.jumlahNilai + pengurangan < 1) return null

  addSeniPengurangan(pertandinganId, nomorJuri, nomorJurus, database)
  return composeLivePayload(pertandinganId, database)
}

export async function inputSkorKemantapan(
  pertandinganId: number,
  nomorJuri: number,
  nilai: number,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri) || !Number.isFinite(nilai)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isTunggalReguJuri(juri)) return null

  setSeniKemantapan(pertandinganId, nomorJuri, Math.trunc(nilai), database)
  return composeLivePayload(pertandinganId, database)
}

export async function inputSkorHukuman(
  pertandinganId: number,
  nomorJuri: number,
  hukuman: { kategori?: unknown; nilai?: unknown },
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri) || !hukuman) return null
  const kategori = typeof hukuman.kategori === 'string' ? hukuman.kategori : ''
  if (!SENI_HUKUMAN_KATEGORI_SET.has(kategori)) return null

  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isTunggalReguJuri(juri)) return null

  const nilai = kategori === 'w-10' ? -10 : -5
  addSeniHukuman(pertandinganId, nomorJuri, kategori, nilai, database)
  return composeLivePayload(pertandinganId, database)
}

export async function hapusSkorHukuman(
  pertandinganId: number,
  nomorJuri: number,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isTunggalReguJuri(juri)) return null

  clearSeniHukuman(pertandinganId, nomorJuri, database)
  return composeLivePayload(pertandinganId, database)
}

export async function setDiskualifikasi(
  pertandinganId: number,
  nomorJuri: number,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  if (!context.dewanJuri[String(nomorJuri)]) return null

  setSeniJuriDiskualifikasi(pertandinganId, nomorJuri, true, database)
  return composeLivePayload(pertandinganId, database)
}

export async function inputSkorGanda(
  pertandinganId: number,
  nomorJuri: number,
  nilai: number,
  kategoriNilai: string,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri) || !Number.isFinite(nilai)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isGandaJuri(juri)) return null

  const component = GANDA_COMPONENT_BY_KATEGORI[kategoriNilai]
  if (!component) return composeLivePayload(pertandinganId, database)

  setSeniGandaNilai(pertandinganId, nomorJuri, component, Math.trunc(nilai), database)
  return composeLivePayload(pertandinganId, database)
}

export async function inputSkorHukumanGanda(
  pertandinganId: number,
  nomorJuri: number,
  kategori: string,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isGandaJuri(juri)) return null
  if (!GANDA_HUKUMAN_KEY_SET.has(kategori)) return composeLivePayload(pertandinganId, database)

  incrementSeniGandaHukuman(pertandinganId, nomorJuri, kategori, database)
  return composeLivePayload(pertandinganId, database)
}

export async function hapusSkorHukumanGanda(
  pertandinganId: number,
  nomorJuri: number,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isGandaJuri(juri)) return null

  clearSeniGandaHukuman(pertandinganId, nomorJuri, database)
  return composeLivePayload(pertandinganId, database)
}

export async function seniPengumumanSkor(
  pertandinganId: number,
  handshakeType: string,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  if (Object.keys(context.dewanJuri).length < SENI_JUROR_COUNT) return null

  const jenis = getTipeSeni(findKategoriSeni(context.match.kategori_id, database))
  const score = hitungSkorSeni(context.dewanJuri, jenis)

  // The handshake type must not steer the formula. Keep a diagnostic only.
  if (handshakeType && handshakeType !== jenis && process.env.NODE_ENV === 'development') {
    console.warn(
      `[seni] publish for match ${pertandinganId}: handshake type ${JSON.stringify(handshakeType)} ` +
        `ignored, category is ${jenis}`,
    )
  }

  database.transaction((tx) => {
    const txDb = tx as unknown as Db
    publishSeniScore(pertandinganId, { totalNilai: score.totalNilai, detail: score }, txDb)
    setPertandinganSeniStatus(pertandinganId, 'SELESAI', txDb)
  })

  return composeLivePayload(pertandinganId, database)
}

function seniTournamentHeader(tournament: Tournament): SeniTournamentHeader {
  return {
    id: tournament.id,
    nama: tournament.nama,
    tempat: tournament.tempat,
    waktu: tournament.waktu,
    logo_1: tournament.logo_1,
    logo_2: tournament.logo_2,
  }
}

function projectKategori(row: KategoriSeni | null): SeniScheduleRow['kategori'] {
  if (!row) return null
  return { id: row.id, nama: row.nama, jenis: row.jenis }
}

function projectRelation(row: { id: number; nama: string | null } | null): { id: number; nama: string | null } | null {
  if (!row) return null
  return { id: row.id, nama: row.nama }
}

export function projectSeniRow(row: DomainScheduleRow): SeniScheduleRow {
  return {
    id: row.id,
    nomor_pool: row.nomor_pool,
    nomor_penampil: row.nomor_penampil,
    tanggal_pertandingan: row.tanggal_pertandingan,
    skor_akhir: row.skor_akhir,
    kategori: projectKategori(row.kategori),
    pesilat: projectRelation(row.pesilat),
    kontingen: projectRelation(row.kontingen),
    status: { name: row.status.name, value: row.status.value },
  }
}

export function requirePenampilanInTournament(database: Db, tournamentId: number, id: number): PertandinganSeni {
  const match = findPertandinganSeni(id, database)
  if (!match || match.tournament_id !== tournamentId) {
    throw new ApiError('NOT_FOUND', 'Penampilan tidak ditemukan.')
  }
  return match
}

export function buildSeniPoolScreen(
  tournament: Tournament,
  nomorPool: string,
  page: { pertandinganList: DomainScheduleRow[]; pertandinganAktif: DomainScheduleRow | null },
  halamanList: readonly { name: string; label: string }[],
): SeniPoolScreen {
  return seniPoolScreenSchema.parse({
    role: 'admin',
    nomor_pool: nomorPool,
    tournament: seniTournamentHeader(tournament),
    halaman: halamanList.map((entry) => ({ name: entry.name, label: entry.label })),
    pertandinganList: page.pertandinganList.map(projectSeniRow),
    pertandinganAktif: page.pertandinganAktif ? projectSeniRow(page.pertandinganAktif) : null,
    currentUrl: `/turnamen/${tournament.id}/seni/pool/${nomorPool}`,
  })
}

export function buildSeniHalamanScreen(
  database: Db,
  tournament: Tournament,
  nomorPool: string,
  role: string,
  page: { pertandingan: DomainScheduleRow; tipe: TipeSeni },
  forPrinted: boolean,
): SeniHalamanScreen {
  const completePayload = composeLivePayload(page.pertandingan.id, database)
  // The public display must not receive unpublished judge cards in its loader.
  const initialPayload = role === 'display' && completePayload && !completePayload.skor_akhir
    ? { ...completePayload, dewanJuri: undefined }
    : completePayload

  return seniHalamanScreenSchema.parse({
    role,
    nomor_pool: nomorPool,
    tipe: page.tipe,
    pertandingan: projectSeniRow(page.pertandingan),
    tournament: seniTournamentHeader(tournament),
    forPrinted,
    initialPayload,
    currentUrl: `/turnamen/${tournament.id}/seni/pool/${nomorPool}/${role}`,
  })
}
