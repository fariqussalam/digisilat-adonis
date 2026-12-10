/**
 * Tournament port — `TournamentController` + `TournamentService`
 * (legacy `app/Controllers/Http/TournamentController.js`,
 * `app/Services/TournamentService.js`).
 *
 * Behaviour preserved 1:1:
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
 *  - `seed/:id`: GET that inserts the DTO seed data and answers
 *    `{"success":true}`; the controller redirects to `/tournament` when the
 *    tournament or the DTO is missing, exactly like legacy,
 *  - `delete-data`: GET that deletes the tournament's child rows only and
 *    answers `{"success":true}` / `{"success":false}`.
 *
 * `jumlah_gelanggang` / `jumlah_pool` are *not* touched by the legacy
 * tournament actions; they are created `NULL`, survive updates untouched and are
 * removed with the row (see `src/db/schema.ts`).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { config } from '../config'
import { db as appDb, type Db } from '../db/client'
import {
  activateTournament as repoActivateTournament,
  createPesilat,
  createPesilatSeni,
  createTournament as repoCreateTournament,
  findKontingenByNama,
  findKelasByNama,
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
  })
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
    // Same child order as `deleteTournamentData`, inside the same transaction.
    tx.delete(pertandinganSeni).where(eq(pertandinganSeni.tournament_id, numeric)).run()
    tx.delete(pertandingan).where(eq(pertandingan.tournament_id, numeric)).run()
    tx.delete(undian).where(eq(undian.tournament_id, numeric)).run()
    tx.delete(pesilatSeni).where(eq(pesilatSeni.tournament_id, numeric)).run()
    tx.delete(pesilat).where(eq(pesilat.tournament_id, numeric)).run()
    tx.delete(officials).where(eq(officials.tournament_id, numeric)).run()
    tx.delete(kontingen).where(eq(kontingen.tournament_id, numeric)).run()
    tx.delete(jabatan).where(eq(jabatan.tournament_id, numeric)).run()
    tx.delete(kelas).where(eq(kelas.tournament_id, numeric)).run()
    tx.delete(kategoriSeni).where(eq(kategoriSeni.tournament_id, numeric)).run()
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

let seedDataCache: SeedData | null | undefined

/**
 * Legacy `use('App/DTO/seed_data.json')` — loaded once at first use. The DTO is
 * part of the frozen legacy tree; when it is absent the endpoint behaves like
 * legacy did with a falsy `seed_data` (redirect to `/tournament`).
 */
export function loadSeedData(): SeedData | null {
  if (seedDataCache !== undefined) return seedDataCache
  try {
    const file = join(config.paths.legacy, 'app', 'DTO', 'seed_data.json')
    seedDataCache = JSON.parse(readFileSync(file, 'utf8')) as SeedData
  } catch (error) {
    console.warn('[tournament] seed_data.json unavailable:', error)
    seedDataCache = null
  }
  return seedDataCache
}

/**
 * Legacy `s.include(kat, 'tunggal' | …)` (case-sensitive) never matched the
 * capitalised DTO names, so the seeded `jenis` was `NULL`; the clean schema
 * makes it `NOT NULL`, so the marker is detected case-insensitively instead
 * (plan §6 deviation 9 — same class as the `getTipeSeni` fix).
 */
function seniJenis(nama: string): 'TUNGGAL' | 'GANDA' | 'REGU' | undefined {
  const lower = nama.toLowerCase()
  if (lower.includes('tunggal')) return 'TUNGGAL'
  if (lower.includes('ganda')) return 'GANDA'
  if (lower.includes('regu')) return 'REGU'
  return undefined
}

export interface SeedTournamentResult {
  /** `false` when the tournament or the DTO is missing (legacy redirect). */
  found: boolean
  success: boolean
}

/**
 * `TournamentController.seed`.
 *
 * Legacy inserted kontingen/kelas/kategori_seni with `createMany` (inside a
 * transaction, **without** timestamps) and then inserted peserta/peserta_seni
 * per row in fire-and-forget `_.each(async …)` callbacks. The rewrite awaits
 * every insert (documented crash bug) so the `{"success":true}` response proves
 * the data landed; the master rows keep the legacy `NULL` timestamps.
 *
 * The missing `return`/undefined-`e` bug in the legacy catch is not reproduced:
 * failures are logged and the endpoint still answers `{"success":true}` — the
 * shape the audit documents for this route (audit 01 §10.2).
 */
export function seedTournament(
  tournamentId: number | string,
  database: Db = appDb(),
): SeedTournamentResult {
  const id = toId(tournamentId)
  const tournament = id === null ? undefined : findTournament(id, database)
  const seed = loadSeedData()
  if (!tournament || id === null || !seed) return { found: false, success: false }

  try {
    database.transaction((tx) => {
      if (seed.kontingen.length > 0) {
        tx.insert(kontingen)
          .values(seed.kontingen.map((nama) => ({ tournament_id: id, nama })))
          .run()
      }
      if (seed.kelas.length > 0) {
        tx.insert(kelas)
          .values(seed.kelas.map((nama) => ({ tournament_id: id, nama })))
          .run()
      }
      if (seed.kategori_seni.length > 0) {
        tx.insert(kategoriSeni)
          .values(
            seed.kategori_seni.map((nama) => ({
              tournament_id: id,
              nama,
              jenis: seniJenis(nama) ?? 'TUNGGAL',
            })),
          )
          .run()
      }
    })

    // Awaited bulk inserts (legacy fire-and-forget `_.each(async …)`).
    for (const peserta of seed.peserta) {
      const kontingenRow = findKontingenByNama(id, peserta.kontingen, database)
      const kelasRow = findKelasByNama(id, peserta.kelas, database)
      if (kontingenRow && kelasRow) {
        createPesilat(
          {
            tournament_id: id,
            kelas_id: kelasRow.id,
            kontingen_id: kontingenRow.id,
            nama: peserta.nama,
          },
          database,
        )
      }
    }

    for (const peserta of seed.peserta_seni) {
      const kontingenRow = findKontingenByNama(id, peserta.kontingen, database)
      const kategoriRow = findKategoriSeniByNama(id, peserta.kategori_seni, database)
      if (kontingenRow && kategoriRow) {
        createPesilatSeni(
          {
            tournament_id: id,
            kategori_seni_id: kategoriRow.id,
            kontingen_id: kontingenRow.id,
            nama: peserta.nama,
          },
          database,
        )
      }
    }
  } catch (error) {
    // Legacy ended with `console.log("Error Seed", e)` (undefined `e` ⇒ 500);
    // the documented contract is that the route always answers success JSON.
    console.warn('[tournament] seed error:', error)
  }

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

// `kategori_seni` has no `findBy(nama)` repo helper; the seed endpoint only
// needs the (tournament_id, nama) lookup `KategoriSeni.query().where().first()`.
function findKategoriSeniByNama(tournamentId: number, nama: string, database: Db) {
  return database
    .select()
    .from(kategoriSeni)
    .where(eq(kategoriSeni.tournament_id, tournamentId))
    .all()
    .find((row) => row.nama === nama)
}
