import { eq } from 'drizzle-orm'
import { db as appDb, type Db } from '../db/client'
import {
  createPesilat,
  createPesilatSeni,
  createTournament as repoCreateTournament,
  findTournament,
  listTournaments as repoListTournaments,
  updateTournament as repoUpdateTournament,
} from '../db/repos'
import {
  jabatan,
  kategoriSeni,
  kelas,
  kontingen,
  officials,
  pertandingan,
  pertandinganSeni,
  pesilat,
  pesilatSeni,
  tournament as tournamentTable,
  undian,
  type Tournament,
} from '../db/schema'
import { ApiError } from '../http/errors'
import {
  tournamentDetailSchema,
  tournamentListSchema,
  type TournamentDetail,
  type TournamentList,
  type TournamentRow,
  type TournamentWrite,
} from '../../shared/tournament'

export function getTournamentList(database: Db = appDb()): Tournament[] {
  return repoListTournaments(database)
}

interface CreateTournamentInput {
  nama?: string | null
  tempat?: string | null
  waktu?: string | null
}

export function createTournament(input: CreateTournamentInput, database: Db = appDb()): Tournament {
  return repoCreateTournament(
    {
      nama: (input.nama ?? null) as string,
      tempat: input.tempat ?? null,
      waktu: input.waktu ?? null,
    },
    database,
  )
}

interface UpdateTournamentInput extends CreateTournamentInput {
  id: number | string
  logo_1?: string | null
  logo_2?: string | null
}

export function updateTournament(input: UpdateTournamentInput, database: Db = appDb()): Tournament | undefined {
  const id = toId(input.id)
  if (id === null) return undefined

  // Lucid skipped `undefined` attributes, so an omitted field leaves the
  // column unchanged (the edit form always posts all three text fields).
  const patch: {
    nama?: string
    tempat?: string | null
    waktu?: string | null
    logo_1?: string | null
    logo_2?: string | null
  } = {}
  if (input.nama !== undefined) patch.nama = (input.nama ?? null) as string
  if (input.tempat !== undefined) patch.tempat = input.tempat ?? null
  if (input.waktu !== undefined) patch.waktu = input.waktu ?? null
  if (input.logo_1 !== undefined) patch.logo_1 = input.logo_1
  if (input.logo_2 !== undefined) patch.logo_2 = input.logo_2
  return repoUpdateTournament(id, patch, database)
}

export function deleteTournamentData(tournamentId: number | string, database: Db = appDb()): void {
  const id = toId(tournamentId)
  if (id === null) return
  database.transaction((tx) => {
    deleteTournamentChildren(tx, id)
    tx.update(tournamentTable).set({
      jadwal_generated: 0,
      jadwal_seni_generated: 0,
      jumlah_gelanggang: null,
      jumlah_pool: null,
    }).where(eq(tournamentTable.id, id)).run()
  })
}

function deleteTournamentChildren(tx: Db, id: number): void {
  tx.delete(pertandinganSeni).where(eq(pertandinganSeni.tournament_id, id)).run()
  tx.delete(pertandingan).where(eq(pertandingan.tournament_id, id)).run()
  tx.delete(undian).where(eq(undian.tournament_id, id)).run()
  tx.delete(pesilatSeni).where(eq(pesilatSeni.tournament_id, id)).run()
  tx.delete(pesilat).where(eq(pesilat.tournament_id, id)).run()
  tx.delete(officials).where(eq(officials.tournament_id, id)).run()
  tx.delete(kontingen).where(eq(kontingen.tournament_id, id)).run()
  tx.delete(jabatan).where(eq(jabatan.tournament_id, id)).run()
  tx.delete(kelas).where(eq(kelas.tournament_id, id)).run()
  tx.delete(kategoriSeni).where(eq(kategoriSeni.tournament_id, id)).run()
}

function deleteTournamentAndData(id: number | string, database: Db = appDb()): boolean {
  const numeric = toId(id)
  if (numeric === null || !findTournament(numeric, database)) return false

  database.transaction((tx) => {
    deleteTournamentChildren(tx, numeric)
    tx.delete(tournamentTable).where(eq(tournamentTable.id, numeric)).run()
  })
  return true
}

interface SeedPeserta {
  nama: string
  kelas: string
  kontingen: string
}

interface SeedPesertaSeni {
  nama: string
  kategori_seni: string
  kontingen: string
}

interface SeedData {
  kontingen: string[]
  kelas: string[]
  kategori_seni: string[]
  peserta: SeedPeserta[]
  peserta_seni: SeedPesertaSeni[]
}

// Explicitly fictional examples. The old vendored DTO contains historical names
// of unknown provenance and must not be copied into an operator's tournament.
const SAMPLE_DATA: SeedData = {
  kontingen: ['Contoh Alpha', 'Contoh Beta'],
  kelas: ['Kelas Contoh'],
  kategori_seni: ['Tunggal Contoh', 'Ganda Contoh', 'Regu Contoh'],
  peserta: [
    { nama: 'Pesilat Contoh A', kelas: 'Kelas Contoh', kontingen: 'Contoh Alpha' },
    { nama: 'Pesilat Contoh B', kelas: 'Kelas Contoh', kontingen: 'Contoh Beta' },
  ],
  peserta_seni: [
    { nama: 'Tunggal Contoh A', kategori_seni: 'Tunggal Contoh', kontingen: 'Contoh Alpha' },
    { nama: 'Ganda Contoh A', kategori_seni: 'Ganda Contoh', kontingen: 'Contoh Alpha' },
    { nama: 'Regu Contoh B', kategori_seni: 'Regu Contoh', kontingen: 'Contoh Beta' },
  ],
}

function loadSeedData(): SeedData {
  return SAMPLE_DATA
}

function seniJenis(nama: string): 'TUNGGAL' | 'GANDA' | 'REGU' | undefined {
  const lower = nama.toLowerCase()
  if (lower.includes('tunggal')) return 'TUNGGAL'
  if (lower.includes('ganda')) return 'GANDA'
  if (lower.includes('regu')) return 'REGU'
  return undefined
}

interface SeedTournamentResult {
  found: boolean
  success: boolean
}

class TournamentHasDataError extends Error {
  constructor() {
    super('Turnamen sudah memiliki data. Gunakan turnamen kosong untuk memuat data contoh.')
    this.name = 'TournamentHasDataError'
  }
}

function seedTournament(
  tournamentId: number | string,
  database: Db = appDb(),
): SeedTournamentResult {
  const id = toId(tournamentId)
  if (id === null || !findTournament(id, database)) return { found: false, success: false }
  const seed = loadSeedData()

  database.transaction((tx) => {
    // Check every tournament-owned table before inserting anything, including
    // data that does not happen to appear in the sample.
    const ownedTables = [pertandinganSeni, pertandingan, undian, pesilatSeni, pesilat,
      officials, kontingen, jabatan, kelas, kategoriSeni] as const
    if (ownedTables.some((table) => tx.select({ id: table.id }).from(table)
      .where(eq(table.tournament_id, id)).limit(1).get())) {
      throw new TournamentHasDataError()
    }
    const contingents = tx.insert(kontingen).values(seed.kontingen.map((nama) => ({ tournament_id: id, nama }))).returning().all()
    const classes = tx.insert(kelas).values(seed.kelas.map((nama) => ({ tournament_id: id, nama }))).returning().all()
    const categories = tx.insert(kategoriSeni).values(seed.kategori_seni.map((nama) => ({
      tournament_id: id, nama, jenis: seniJenis(nama) ?? 'TUNGGAL',
    }))).returning().all()

    for (const peserta of seed.peserta) {
      const contingent = contingents.find((row) => row.nama === peserta.kontingen)
      const category = classes.find((row) => row.nama === peserta.kelas)
      if (!contingent || !category) throw new Error('Invalid sample participant references')
      createPesilat({ tournament_id: id, kelas_id: category.id, kontingen_id: contingent.id, nama: peserta.nama }, tx)
    }
    for (const peserta of seed.peserta_seni) {
      const contingent = contingents.find((row) => row.nama === peserta.kontingen)
      const category = categories.find((row) => row.nama === peserta.kategori_seni)
      if (!contingent || !category) throw new Error('Invalid sample participant references')
      createPesilatSeni({ tournament_id: id, kategori_seni_id: category.id, kontingen_id: contingent.id, nama: peserta.nama }, tx)
    }
  })
  return { found: true, success: true }
}

export function toTournamentRow(row: Tournament): TournamentRow {
  return {
    id: row.id,
    nama: row.nama,
    tempat: row.tempat,
    waktu: row.waktu,
    jadwal_generated: row.jadwal_generated,
    jadwal_seni_generated: row.jadwal_seni_generated,
  }
}

function toTournamentDetail(row: Tournament): TournamentDetail {
  return {
    ...toTournamentRow(row),
    logo_1: row.logo_1 ?? null,
    logo_2: row.logo_2 ?? null,
    jumlah_gelanggang: row.jumlah_gelanggang ?? null,
    jumlah_pool: row.jumlah_pool ?? null,
  }
}

export function listTournaments(database: Db = appDb()): TournamentList {
  return tournamentListSchema.parse({
    tournaments: getTournamentList(database).map(toTournamentRow),
  })
}

export function tournamentDetail(tournament: Tournament): TournamentDetail {
  return tournamentDetailSchema.parse(toTournamentDetail(tournament))
}

export function createTournamentRecord(input: TournamentWrite, database: Db = appDb()): TournamentDetail {
  const row = createTournament({ nama: input.nama, tempat: input.tempat, waktu: input.waktu }, database)
  return tournamentDetailSchema.parse(toTournamentDetail(row))
}

interface UpdateTournamentRecordInput {
  nama?: string
  tempat?: string | null
  waktu?: string | null
}

export function updateTournamentRecord(
  id: number,
  input: UpdateTournamentRecordInput,
  database: Db = appDb(),
): TournamentDetail | null {
  const patch: UpdateTournamentRecordInput = {}
  if (input.nama !== undefined) patch.nama = input.nama
  if (input.tempat !== undefined) patch.tempat = blankToNull(input.tempat)
  if (input.waktu !== undefined) patch.waktu = blankToNull(input.waktu)

  const row = updateTournament({ id, ...patch }, database)
  return row ? tournamentDetailSchema.parse(toTournamentDetail(row)) : null
}

export function deleteTournamentRecord(tournament: Tournament, database: Db = appDb()): void {
  deleteTournamentAndData(tournament.id, database)
}

export function seedTournamentRecord(id: number, database: Db = appDb()): void {
  let result: SeedTournamentResult
  try {
    result = seedTournament(id, database)
  } catch (error) {
    if (error instanceof TournamentHasDataError) throw new ApiError('CONFLICT', error.message)
    throw error
  }
  if (!result.success) throw new ApiError('INTERNAL', 'Data contoh tidak tersedia.')
}

function toId(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function blankToNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}
