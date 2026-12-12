/**
 * Tournament port — `TournamentController` + `TournamentService`
 * (legacy `app/Controllers/Http/TournamentController.js`,
 * `app/Services/TournamentService.js`).
 *
 * Tournament operations:
 *  - `index`: every tournament, oldest `id` first (`Tournament.all()`),
 *  - `create`: INSERT with only `nama/tempat/waktu` (no validation; the views
 *    supply the required attributes),
 *  - `update`: only `id/nama/tempat/waktu/url_logo_1/url_logo_2` are read;
 *    a **falsy** `url_logo_1`/`url_logo_2` means "replace the logo", so the
 *    handler uploads field `logo_1`/`logo_2` and the column becomes the new URL
 *    (or `NULL` when no file was chosen). A truthy URL keeps the current logo —
 *    the legacy Lucid update skipped `undefined` attributes (audit 01 §14.13),
 *  - `delete`: child rows first (`deleteTournamentData`), then the tournament,
 *    with the legacy swallow-and-redirect error handling in the controller,
 *  - `activate`: exactly one `is_active = 1` row (partial unique index in the
 *    clean schema, one transaction here),
 *  - seed inserts fictional samples atomically;
 *  - clear deletes child data and resets the schedule setup in one transaction.
 */
import { eq } from 'drizzle-orm'
import { db as appDb, type Db } from '../db/client'
import {
  activateTournament as repoActivateTournament,
  createPesilat,
  createPesilatSeni,
  createTournament as repoCreateTournament,
  findTournament,
  kategoriSeni,
  kelas,
  kontingen,
  jabatan,
  officials,
  pertandingan,
  pertandinganSeni,
  pesilat,
  pesilatSeni,
  listTournaments,
  tournament as tournamentTable,
  undian,
  updateTournament as repoUpdateTournament,
} from '../db/repos'
import type { Tournament } from '../db/schema'

/* ------------------------------------------------------------------------- */
/* CRUD                                                                       */
/* ------------------------------------------------------------------------- */

/** `TournamentService.getTournamentList` (`Tournament.all().toJSON()`). */
export function getTournamentList(database: Db = appDb()): Tournament[] {
  return listTournaments(database)
}

export interface CreateTournamentInput {
  nama?: string | null
  tempat?: string | null
  waktu?: string | null
}

/** `TournamentService.createTournament`: insert `nama/tempat/waktu` only. */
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

export interface UpdateTournamentInput extends CreateTournamentInput {
  id: number | string
  /**
   * `undefined` keeps the current logo (legacy Lucid skipped undefined
   * attributes); `null` clears it; a string replaces it.
   */
  logo_1?: string | null
  logo_2?: string | null
}

/** `TournamentService.updateTournament`. `undefined` when the row is missing. */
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

export function findTournamentById(id: number | string, database: Db = appDb()): Tournament | undefined {
  const numeric = toId(id)
  return numeric === null ? undefined : findTournament(numeric, database)
}

/**
 * `TournamentService.activateTournament`: all rows `is_active = 0`, then the
 * target `is_active = 1`. The clean schema additionally has a partial unique
 * index, so the two statements run in one transaction.
 */
export function activateTournament(id: number | string, database: Db = appDb()): boolean {
  const numeric = toId(id)
  if (numeric === null || !findTournament(numeric, database)) return false
  repoActivateTournament(numeric, database)
  return true
}

/* ------------------------------------------------------------------------- */
/* delete / delete-data                                                       */
/* ------------------------------------------------------------------------- */

/**
 * `TournamentService.deleteTournamentData` — removes the tournament's children
 * (matches, draws, participants, officials, masters) and keeps the tournament
 * row. The legacy table order is preserved; the clean schema's cascades make it
 * safe either way, and the whole batch runs in one transaction.
 */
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

/** Legacy table order (`pertandingan` … `kategori_seni`), inside the caller's tx. */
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

/**
 * `deleteTournamentData` + `deleteTournament` (legacy `delete` action). The
 * controller catches failures and still redirects; `false` means "no such
 * tournament" (also swallowed by the controller).
 */
export function deleteTournamentAndData(id: number | string, database: Db = appDb()): boolean {
  const numeric = toId(id)
  if (numeric === null || !findTournament(numeric, database)) return false

  database.transaction((tx) => {
    deleteTournamentChildren(tx, numeric)
    tx.delete(tournamentTable).where(eq(tournamentTable.id, numeric)).run()
  })
  return true
}

/* ------------------------------------------------------------------------- */
/* seed/:id                                                                   */
/* ------------------------------------------------------------------------- */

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

export interface SeedData {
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

export function loadSeedData(): SeedData {
  return SAMPLE_DATA
}

/** Assign the matching discipline to each fictional Seni category. */
function seniJenis(nama: string): 'TUNGGAL' | 'GANDA' | 'REGU' | undefined {
  const lower = nama.toLowerCase()
  if (lower.includes('tunggal')) return 'TUNGGAL'
  if (lower.includes('ganda')) return 'GANDA'
  if (lower.includes('regu')) return 'REGU'
  return undefined
}

export interface SeedTournamentResult {
  /** `false` when the tournament does not exist. */
  found: boolean
  success: boolean
}

export class TournamentHasDataError extends Error {
  constructor() {
    super('Turnamen sudah memiliki data. Gunakan turnamen kosong untuk memuat data contoh.')
    this.name = 'TournamentHasDataError'
  }
}

/** Insert a complete fictional sample, or roll every insert back on failure. */
export function seedTournament(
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

/* ------------------------------------------------------------------------- */
/* helpers                                                                    */
/* ------------------------------------------------------------------------- */

function toId(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}
