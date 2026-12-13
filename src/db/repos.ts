/**
 * Typed repository layer — the write/read interface every other phase calls.
 *
 * This is deliberately *not* a full ORM abstraction: it is a thin, documented
 * wrapper over Drizzle + `bun:sqlite` for the queries the legacy services made
 * (`Pertandingan.query().where({tournament_id, kelas_id})`, `findBy('nama')`,
 * read-modify-write of the score JSON, …), with the legacy contract each
 * function serves noted next to it.
 *
 * Conventions
 *  - Rows are returned with the legacy snake_case column names, so callers can
 *    build JSON payloads/views without a mapping layer.
 *  - IDs are the legacy ids (preserved by the importer).
 *  - `created_at` / `updated_at` are written as `YYYY-MM-DD HH:mm:ss`.
 *  - Every multi-row mutation runs inside `transaction()` (imported from
 *    `./client`) so the legacy lost-update race cannot happen.
 *  - Functions take an optional `database` last argument; it defaults to the
 *    shared app connection. Tests/importer pass a disposable Drizzle handle.
 */
import { and, asc, desc, eq } from 'drizzle-orm'
import { config } from '../config'
import { db as appDb, type Db } from './client'
import {
  jabatan,
  kategoriSeni,
  kelas,
  kontingen,
  officials,
  pertandingan,
  pertandinganSeni,
  pesertaUndian,
  pesilat,
  pesilatSeni,
  seniPenilaian,
  tandingPenilaian,
  tournament,
  undian,
  type Jabatan,
  type KategoriSeni,
  type Kelas,
  type Kontingen,
  type Official,
  type Pertandingan,
  type PertandinganSeni,
  type PesertaUndian,
  type Pesilat,
  type PesilatSeni,
  type SeniPenilaian,
  type TandingPenilaian,
  type Tournament,
  type Undian,
} from './schema'
import { nowStamp } from './time'

export { nowStamp }

/* ------------------------------------------------------------------------- */
/* Composite row types (legacy `getPesilatTanding` / `getPesilatSeni` shapes) */
/* ------------------------------------------------------------------------- */

/* ------------------------------------------------------------------------- */
/* Tournaments                                                                */
/* ------------------------------------------------------------------------- */

/** `TournamentService.getTournamentList` — every tournament, oldest id first. */
export function listTournaments(database: Db = appDb()): Tournament[] {
  return database.select().from(tournament).orderBy(asc(tournament.id)).all()
}

export function findTournament(id: number, database: Db = appDb()): Tournament | undefined {
  return database.select().from(tournament).where(eq(tournament.id, id)).get()
}

export function createTournament(
  input: Partial<typeof tournament.$inferInsert> & { nama: string },
  database: Db = appDb(),
): Tournament {
  const stamp = nowStamp()
  return database
    .insert(tournament)
    .values({
      created_at: stamp,
      updated_at: stamp,
      jadwal_generated: 0,
      jadwal_seni_generated: 0,
      ...input,
    })
    .returning()
    .get()
}

export function updateTournament(
  id: number,
  patch: Partial<typeof tournament.$inferInsert>,
  database: Db = appDb(),
): Tournament | undefined {
  return database
    .update(tournament)
    .set({ ...patch, updated_at: nowStamp() })
    .where(eq(tournament.id, id))
    .returning()
    .get()
}

/** `TournamentController.delete` — children cascade in the clean schema. */
export function deleteTournament(id: number, database: Db = appDb()): boolean {
  return database.delete(tournament).where(eq(tournament.id, id)).returning({ id: tournament.id }).get() !== undefined
}

/* ------------------------------------------------------------------------- */
/* Kelas / kategori seni / kontingen / jabatan masters                        */
/* ------------------------------------------------------------------------- */

export function listKelas(tournamentId: number, database: Db = appDb()): Kelas[] {
  return database.select().from(kelas).where(eq(kelas.tournament_id, tournamentId)).orderBy(asc(kelas.id)).all()
}

export function findKelas(id: number, database: Db = appDb()): Kelas | undefined {
  return database.select().from(kelas).where(eq(kelas.id, id)).get()
}

/** Legacy lookups were `where({tournament_id, nama})` (`findBy`). */
export function createKelas(
  input: { tournament_id: number; nama: string } & Partial<typeof kelas.$inferInsert>,
  database: Db = appDb(),
): Kelas {
  const stamp = nowStamp()
  return database.insert(kelas).values({ created_at: stamp, updated_at: stamp, ...input }).returning().get()
}

export function updateKelas(
  id: number,
  patch: Partial<typeof kelas.$inferInsert>,
  database: Db = appDb(),
): Kelas | undefined {
  return database.update(kelas).set({ ...patch, updated_at: nowStamp() }).where(eq(kelas.id, id)).returning().get()
}

export function deleteKelas(id: number, database: Db = appDb()): boolean {
  return database.delete(kelas).where(eq(kelas.id, id)).returning({ id: kelas.id }).get() !== undefined
}

export function listKategoriSeni(tournamentId: number, database: Db = appDb()): KategoriSeni[] {
  return database
    .select()
    .from(kategoriSeni)
    .where(eq(kategoriSeni.tournament_id, tournamentId))
    .orderBy(asc(kategoriSeni.id))
    .all()
}

export function findKategoriSeni(id: number, database: Db = appDb()): KategoriSeni | undefined {
  return database.select().from(kategoriSeni).where(eq(kategoriSeni.id, id)).get()
}

export function createKategoriSeni(
  input: { tournament_id: number; nama: string; jenis: 'TUNGGAL' | 'GANDA' | 'REGU' },
  database: Db = appDb(),
): KategoriSeni {
  const stamp = nowStamp()
  return database.insert(kategoriSeni).values({ created_at: stamp, updated_at: stamp, ...input }).returning().get()
}

export function updateKategoriSeni(
  id: number,
  patch: Partial<typeof kategoriSeni.$inferInsert>,
  database: Db = appDb(),
): KategoriSeni | undefined {
  return database
    .update(kategoriSeni)
    .set({ ...patch, updated_at: nowStamp() })
    .where(eq(kategoriSeni.id, id))
    .returning()
    .get()
}

export function deleteKategoriSeni(id: number, database: Db = appDb()): boolean {
  return database.delete(kategoriSeni).where(eq(kategoriSeni.id, id)).returning({ id: kategoriSeni.id }).get() !== undefined
}

export function listKontingen(tournamentId: number, database: Db = appDb()): Kontingen[] {
  return database
    .select()
    .from(kontingen)
    .where(eq(kontingen.tournament_id, tournamentId))
    .orderBy(asc(kontingen.id))
    .all()
}

export function findKontingen(id: number, database: Db = appDb()): Kontingen | undefined {
  return database.select().from(kontingen).where(eq(kontingen.id, id)).get()
}

export function createKontingen(
  input: { tournament_id: number; nama: string },
  database: Db = appDb(),
): Kontingen {
  const stamp = nowStamp()
  return database.insert(kontingen).values({ created_at: stamp, updated_at: stamp, ...input }).returning().get()
}

export function updateKontingen(
  id: number,
  patch: Partial<typeof kontingen.$inferInsert>,
  database: Db = appDb(),
): Kontingen | undefined {
  return database
    .update(kontingen)
    .set({ ...patch, updated_at: nowStamp() })
    .where(eq(kontingen.id, id))
    .returning()
    .get()
}

export function deleteKontingen(id: number, database: Db = appDb()): boolean {
  return database.delete(kontingen).where(eq(kontingen.id, id)).returning({ id: kontingen.id }).get() !== undefined
}

export function listJabatan(tournamentId: number, database: Db = appDb()): Jabatan[] {
  return database.select().from(jabatan).where(eq(jabatan.tournament_id, tournamentId)).orderBy(asc(jabatan.id)).all()
}

export function findJabatan(id: number, database: Db = appDb()): Jabatan | undefined {
  return database.select().from(jabatan).where(eq(jabatan.id, id)).get()
}

export function createJabatan(input: { tournament_id: number; nama: string }, database: Db = appDb()): Jabatan {
  const stamp = nowStamp()
  return database.insert(jabatan).values({ created_at: stamp, updated_at: stamp, ...input }).returning().get()
}

export function updateJabatan(
  id: number,
  patch: Partial<typeof jabatan.$inferInsert>,
  database: Db = appDb(),
): Jabatan | undefined {
  return database.update(jabatan).set({ ...patch, updated_at: nowStamp() }).where(eq(jabatan.id, id)).returning().get()
}

export function deleteJabatan(id: number, database: Db = appDb()): boolean {
  return database.delete(jabatan).where(eq(jabatan.id, id)).returning({ id: jabatan.id }).get() !== undefined
}

/**
 * `KategoriService.getKategoriList` — the aggregated shape the legacy
 * `KategoriController.index` rendered (`legacy/fixtures/services/kategori-list.json`).
 * Only KONTINGEN + KELAS are included (seni is listed separately by the view).
 */
export interface KategoriGroup<T> {
  type: 'KONTINGEN' | 'KELAS'
  name: string
  list: T[]
}

export function listKategori(
  tournamentId: number,
  database: Db = appDb(),
): [KategoriGroup<Kontingen>, KategoriGroup<Kelas>] {
  return [
    { type: 'KONTINGEN', name: 'Kontingen', list: listKontingen(tournamentId, database) },
    { type: 'KELAS', name: 'Kelas', list: listKelas(tournamentId, database) },
  ]
}

/* ------------------------------------------------------------------------- */
/* Pesilat (tanding)                                                          */
/* ------------------------------------------------------------------------- */

export function listPesilat(
  filter: { tournamentId: number; kelasId?: number; kontingenId?: number },
  database: Db = appDb(),
): Pesilat[] {
  const conditions = [eq(pesilat.tournament_id, filter.tournamentId)]
  if (filter.kelasId !== undefined) conditions.push(eq(pesilat.kelas_id, filter.kelasId))
  if (filter.kontingenId !== undefined) conditions.push(eq(pesilat.kontingen_id, filter.kontingenId))
  return database
    .select()
    .from(pesilat)
    .where(and(...conditions))
    .orderBy(asc(pesilat.id))
    .all()
}

export function findPesilat(id: number, database: Db = appDb()): Pesilat | undefined {
  return database.select().from(pesilat).where(eq(pesilat.id, id)).get()
}

/**
 * `PesilatService.getPesilatTandingList` (ungrouped rows + relations).
 *
 * Batched: the legacy list issued one kelas + one kontingen query per athlete
 * (the `/peserta/tanding` N+1), now one `IN (...)` per relation for the page.
 */
export function listPesilatWithRelations(tournamentId: number, database: Db = appDb()) {
  return database.query.pesilat
    .findMany({ where: eq(pesilat.tournament_id, tournamentId), orderBy: asc(pesilat.id), with: { kelas: true, kontingen: true } })
    .sync()
}

export function createPesilat(
  input: { tournament_id: number; kelas_id: number; kontingen_id: number; nama: string },
  database: Db = appDb(),
): Pesilat {
  const stamp = nowStamp()
  return database.insert(pesilat).values({ created_at: stamp, updated_at: stamp, ...input }).returning().get()
}

export function updatePesilat(
  id: number,
  patch: Partial<typeof pesilat.$inferInsert>,
  database: Db = appDb(),
): Pesilat | undefined {
  return database
    .update(pesilat)
    .set({ ...patch, updated_at: nowStamp() })
    .where(eq(pesilat.id, id))
    .returning()
    .get()
}

export function deletePesilat(id: number, database: Db = appDb()): boolean {
  return database.delete(pesilat).where(eq(pesilat.id, id)).returning({ id: pesilat.id }).get() !== undefined
}

/* ------------------------------------------------------------------------- */
/* Pesilat seni / anggota                                                     */
/* ------------------------------------------------------------------------- */

export function listPesilatSeni(
  filter: { tournamentId: number; kategoriSeniId?: number; kontingenId?: number },
  database: Db = appDb(),
): PesilatSeni[] {
  const conditions = [eq(pesilatSeni.tournament_id, filter.tournamentId)]
  if (filter.kategoriSeniId !== undefined) conditions.push(eq(pesilatSeni.kategori_seni_id, filter.kategoriSeniId))
  if (filter.kontingenId !== undefined) conditions.push(eq(pesilatSeni.kontingen_id, filter.kontingenId))
  return database
    .select()
    .from(pesilatSeni)
    .where(and(...conditions))
    .orderBy(asc(pesilatSeni.id))
    .all()
}

export function findPesilatSeni(id: number, database: Db = appDb()): PesilatSeni | undefined {
  return database.select().from(pesilatSeni).where(eq(pesilatSeni.id, id)).get()
}

/** `PesilatService.getPesilatSeni` — the seni payload `pesilat` object. */
export function findPesilatSeniWithRelations(id: number, database: Db = appDb()) {
  return database.query.pesilatSeni.findFirst({ where: eq(pesilatSeni.id, id), with: { kategori_seni: true, kontingen: true } }).sync() ?? null
}

export function createPesilatSeni(
  input: { tournament_id: number; kategori_seni_id: number; kontingen_id: number; nama?: string | null },
  database: Db = appDb(),
): PesilatSeni {
  const stamp = nowStamp()
  return database.insert(pesilatSeni).values({ created_at: stamp, updated_at: stamp, ...input }).returning().get()
}

export function updatePesilatSeni(
  id: number,
  patch: Partial<typeof pesilatSeni.$inferInsert>,
  database: Db = appDb(),
): PesilatSeni | undefined {
  return database
    .update(pesilatSeni)
    .set({ ...patch, updated_at: nowStamp() })
    .where(eq(pesilatSeni.id, id))
    .returning()
    .get()
}

export function deletePesilatSeni(id: number, database: Db = appDb()): boolean {
  return database.delete(pesilatSeni).where(eq(pesilatSeni.id, id)).returning({ id: pesilatSeni.id }).get() !== undefined
}

/* ------------------------------------------------------------------------- */
/* Officials                                                                  */
/* ------------------------------------------------------------------------- */

export function findOfficial(id: number, database: Db = appDb()): Official | undefined {
  return database.select().from(officials).where(eq(officials.id, id)).get()
}

/**
 * `PesilatService.getOfficialList` — row + `jabatan` + `kontingen`, batched
 * (the legacy list issued two lookups per official).
 */
export function listOfficialsWithRelations(tournamentId: number, database: Db = appDb()) {
  return database.query.officials
    .findMany({ where: eq(officials.tournament_id, tournamentId), orderBy: asc(officials.id), with: { jabatan: true, kontingen: true } })
    .sync()
}

export function createOfficial(
  input: {
    tournament_id: number
    nama: string
    kontingen_id?: number | null
    jabatan_id?: number | null
  },
  database: Db = appDb(),
): Official {
  const stamp = nowStamp()
  return database.insert(officials).values({ created_at: stamp, updated_at: stamp, ...input }).returning().get()
}

export function updateOfficial(
  id: number,
  patch: Partial<typeof officials.$inferInsert>,
  database: Db = appDb(),
): Official | undefined {
  return database
    .update(officials)
    .set({ ...patch, updated_at: nowStamp() })
    .where(eq(officials.id, id))
    .returning()
    .get()
}

export function deleteOfficial(id: number, database: Db = appDb()): boolean {
  return database.delete(officials).where(eq(officials.id, id)).returning({ id: officials.id }).get() !== undefined
}

/* ------------------------------------------------------------------------- */
/* Undian + peserta undian                                                    */
/* ------------------------------------------------------------------------- */

export function listUndian(tournamentId: number, type?: 'tanding' | 'seni', database: Db = appDb()): Undian[] {
  const conditions = [eq(undian.tournament_id, tournamentId)]
  if (type) conditions.push(eq(undian.type, type))
  return database
    .select()
    .from(undian)
    .where(and(...conditions))
    .orderBy(asc(undian.id))
    .all()
}

export function findUndian(id: number, database: Db = appDb()): Undian | undefined {
  return database.select().from(undian).where(eq(undian.id, id)).get()
}

/** `UndianService.tanding` used `findOrCreate({kelas_id, tournament_id})`. */
export function findUndianTanding(tournamentId: number, kelasId: number, database: Db = appDb()): Undian | undefined {
  return database
    .select()
    .from(undian)
    .where(and(eq(undian.tournament_id, tournamentId), eq(undian.kelas_id, kelasId), eq(undian.type, 'tanding')))
    .get()
}

/** `UndianService.seni` used `findOrCreate({kategori_seni_id, tournament_id})`. */
export function findUndianSeni(
  tournamentId: number,
  kategoriSeniId: number,
  database: Db = appDb(),
): Undian | undefined {
  return database
    .select()
    .from(undian)
    .where(
      and(
        eq(undian.tournament_id, tournamentId),
        eq(undian.kategori_seni_id, kategoriSeniId),
        eq(undian.type, 'seni'),
      ),
    )
    .get()
}

export function createUndian(
  input: {
    tournament_id: number
    type: 'tanding' | 'seni'
    kelas_id?: number | null
    kategori_seni_id?: number | null
    draw_count?: number
    is_locked?: number
  },
  database: Db = appDb(),
): Undian {
  const stamp = nowStamp()
  return database
    .insert(undian)
    .values({
      created_at: stamp,
      updated_at: stamp,
      draw_count: 0,
      is_locked: 0,
      ...input,
      kelas_id: input.kelas_id ?? null,
      kategori_seni_id: input.kategori_seni_id ?? null,
    })
    .returning()
    .get()
}

export function findOrCreateUndianTanding(
  tournamentId: number,
  kelasId: number,
  database: Db = appDb(),
): Undian {
  const existing = findUndianTanding(tournamentId, kelasId, database)
  if (existing) return existing
  return createUndian({ tournament_id: tournamentId, type: 'tanding', kelas_id: kelasId }, database)
}

export function findOrCreateUndianSeni(
  tournamentId: number,
  kategoriSeniId: number,
  database: Db = appDb(),
): Undian {
  const existing = findUndianSeni(tournamentId, kategoriSeniId, database)
  if (existing) return existing
  return createUndian({ tournament_id: tournamentId, type: 'seni', kategori_seni_id: kategoriSeniId }, database)
}

export function updateUndian(
  id: number,
  patch: Partial<typeof undian.$inferInsert>,
  database: Db = appDb(),
): Undian | undefined {
  return database.update(undian).set({ ...patch, updated_at: nowStamp() }).where(eq(undian.id, id)).returning().get()
}

/** `UndianController.kunciUndian`: lock/unlock protects nothing in legacy; here it is persisted. */
export function setUndianLocked(id: number, locked: boolean, database: Db = appDb()): Undian | undefined {
  return updateUndian(id, { is_locked: locked ? 1 : 0 }, database)
}

export function listPesertaUndian(undianId: number, database: Db = appDb()): PesertaUndian[] {
  return database
    .select()
    .from(pesertaUndian)
    .where(eq(pesertaUndian.undian_id, undianId))
    .orderBy(asc(pesertaUndian.nomor_undian))
    .all()
}

/**
 * `UndianService.tanding/seni` renumbered the same rows in place; this replaces
 * the draw atomically (delete all then insert the new permutation).
 */
export function replacePesertaUndian(
  undianId: number,
  entries: { pesilat_id?: number | null; pesilat_seni_id?: number | null; nomor_undian: number }[],
  database: Db = appDb(),
): PesertaUndian[] {
  const stamp = nowStamp()
  return database.transaction((tx) => {
    tx.delete(pesertaUndian).where(eq(pesertaUndian.undian_id, undianId)).run()
    return entries.map((entry) =>
      tx
        .insert(pesertaUndian)
        .values({
          undian_id: undianId,
          pesilat_id: entry.pesilat_id ?? null,
          pesilat_seni_id: entry.pesilat_seni_id ?? null,
          nomor_undian: entry.nomor_undian,
          created_at: stamp,
          updated_at: stamp,
        })
        .returning()
        .get(),
    )
  })
}

/* ------------------------------------------------------------------------- */
/* Pertandingan (tanding)                                                     */
/* ------------------------------------------------------------------------- */

export interface PertandinganFilter {
  tournamentId: number
  kelasId?: number
  nomorGelanggang?: number
  ronde?: number
}

export function listPertandingan(filter: PertandinganFilter, database: Db = appDb()): Pertandingan[] {
  const conditions = [eq(pertandingan.tournament_id, filter.tournamentId)]
  if (filter.kelasId !== undefined) conditions.push(eq(pertandingan.kelas_id, filter.kelasId))
  if (filter.nomorGelanggang !== undefined) conditions.push(eq(pertandingan.nomor_gelanggang, filter.nomorGelanggang))
  if (filter.ronde !== undefined) conditions.push(eq(pertandingan.ronde, filter.ronde))
  return database
    .select()
    .from(pertandingan)
    .where(and(...conditions))
    .orderBy(asc(pertandingan.kelas_id), asc(pertandingan.ronde), asc(pertandingan.id))
    .all()
}

export function findPertandingan(id: number, database: Db = appDb()): Pertandingan | undefined {
  return database.select().from(pertandingan).where(eq(pertandingan.id, id)).get()
}

export function updatePertandingan(
  id: number,
  patch: Partial<typeof pertandingan.$inferInsert>,
  database: Db = appDb(),
): Pertandingan | undefined {
  return database
    .update(pertandingan)
    .set({ ...patch, updated_at: nowStamp() })
    .where(eq(pertandingan.id, id))
    .returning()
    .get()
}

/** `TandingController.mulaiPertandingan` / status transitions. */
export function setPertandinganStatus(
  id: number,
  status: 'BELUM_DIMULAI' | 'BERJALAN' | 'SELESAI',
  database: Db = appDb(),
): Pertandingan | undefined {
  return updatePertandingan(id, { status }, database)
}

/** `kontrol-ronde`: clamp to 1..3 like `TandingService.kontrolRonde`. */
export function setScoringRound(id: number, ronde: number, database: Db = appDb()): Pertandingan | undefined {
  const clamped = Math.min(3, Math.max(1, Math.trunc(ronde)))
  return updatePertandingan(id, { skor_ronde: clamped }, database)
}

/* ------------------------------------------------------------------------- */
/* Tanding scores (normalised replacement for the JSON blob write paths)      */
/* ------------------------------------------------------------------------- */

export function listTandingPenilaian(pertandinganId: number, juriNo?: number, database: Db = appDb()): TandingPenilaian[] {
  const conditions = [eq(tandingPenilaian.pertandingan_id, pertandinganId)]
  if (juriNo !== undefined) conditions.push(eq(tandingPenilaian.juri_no, juriNo))
  return database
    .select()
    .from(tandingPenilaian)
    .where(and(...conditions))
    .orderBy(asc(tandingPenilaian.juri_no), asc(tandingPenilaian.posisi))
    .all()
}

/**
 * `input-skor`: append one score in a transaction. The legacy read-modify-write
 * of the whole JSON blob lost concurrent entries (audit 05 §7); a row insert
 * cannot.
 */
export function addTandingPenilaian(
  input: {
    pertandingan_id: number
    juri_no: number
    sudut: 'merah' | 'biru'
    ronde: number
    indikator?: '+' | '-' | null
    nilai: number
    nilaiString?: number | string | null
  },
  database: Db = appDb(),
): TandingPenilaian {
  if (input.juri_no < 1 || input.juri_no > config.scoring.judges) {
    throw new Error(`nomorJuri out of range (1..${config.scoring.judges}): ${input.juri_no}`)
  }
  const ronde = Math.min(3, Math.max(1, Math.trunc(input.ronde)))
  return database.transaction((tx) => {
    const last = tx
      .select({ posisi: tandingPenilaian.posisi })
      .from(tandingPenilaian)
      .where(and(eq(tandingPenilaian.pertandingan_id, input.pertandingan_id), eq(tandingPenilaian.juri_no, input.juri_no)))
      .orderBy(desc(tandingPenilaian.posisi))
      .limit(1)
      .get()
    return tx
      .insert(tandingPenilaian)
      .values({
        pertandingan_id: input.pertandingan_id,
        juri_no: input.juri_no,
        sudut: input.sudut,
        ronde,
        indikator: input.indikator ?? null,
        nilai: input.nilai,
        nilai_string:
          input.nilaiString === undefined || input.nilaiString === null ? null : JSON.stringify(input.nilaiString),
        posisi: (last?.posisi ?? -1) + 1,
      })
      .returning()
      .get()
  })
}

/**
 * `hapus-skor`: remove the newest entry matching (juri, sudut, ronde).
 * Legacy `findLastIndex` did exactly this on the JSON array.
 */
export function deleteLastTandingPenilaian(
  pertandinganId: number,
  juriNo: number,
  sudut: 'merah' | 'biru',
  ronde: number,
  database: Db = appDb(),
): TandingPenilaian | undefined {
  return database.transaction((tx) => {
    const row = tx
      .select()
      .from(tandingPenilaian)
      .where(
        and(
          eq(tandingPenilaian.pertandingan_id, pertandinganId),
          eq(tandingPenilaian.juri_no, juriNo),
          eq(tandingPenilaian.sudut, sudut),
          eq(tandingPenilaian.ronde, ronde),
        ),
      )
      .orderBy(desc(tandingPenilaian.posisi))
      .limit(1)
      .get()
    if (!row) return undefined
    tx.delete(tandingPenilaian).where(eq(tandingPenilaian.id, row.id)).run()
    return row
  })
}

/* ------------------------------------------------------------------------- */
/* Pertandingan seni + scores                                                 */
/* ------------------------------------------------------------------------- */

export function listPertandinganSeni(
  filter: { tournamentId: number; kategoriId?: number; nomorPool?: number },
  database: Db = appDb(),
): PertandinganSeni[] {
  const conditions = [eq(pertandinganSeni.tournament_id, filter.tournamentId)]
  if (filter.kategoriId !== undefined) conditions.push(eq(pertandinganSeni.kategori_id, filter.kategoriId))
  if (filter.nomorPool !== undefined) conditions.push(eq(pertandinganSeni.nomor_pool, filter.nomorPool))
  return database
    .select()
    .from(pertandinganSeni)
    .where(and(...conditions))
    .orderBy(asc(pertandinganSeni.nomor_pool), asc(pertandinganSeni.nomor_penampil), asc(pertandinganSeni.id))
    .all()
}

export function findPertandinganSeni(id: number, database: Db = appDb()): PertandinganSeni | undefined {
  return database.select().from(pertandinganSeni).where(eq(pertandinganSeni.id, id)).get()
}

export function createPertandinganSeni(
  input: {
    tournament_id: number
    kategori_id: number
    pesilat_seni_id: number
    peserta_undian_id?: number | null
    nomor_pool?: number | null
    nomor_penampil?: string | null
  },
  database: Db = appDb(),
): PertandinganSeni {
  const stamp = nowStamp()
  return database
    .insert(pertandinganSeni)
    .values({
      created_at: stamp,
      updated_at: stamp,
      status: 'BELUM_DIMULAI',
      diskualifikasi: 0,
      is_initialised: 0,
      ...input,
      peserta_undian_id: input.peserta_undian_id ?? null,
      nomor_pool: input.nomor_pool ?? null,
      nomor_penampil: input.nomor_penampil ?? null,
    })
    .returning()
    .get()
}

export function updatePertandinganSeni(
  id: number,
  patch: Partial<typeof pertandinganSeni.$inferInsert>,
  database: Db = appDb(),
): PertandinganSeni | undefined {
  return database
    .update(pertandinganSeni)
    .set({ ...patch, updated_at: nowStamp() })
    .where(eq(pertandinganSeni.id, id))
    .returning()
    .get()
}

/**
 * `SeniController.mulaiPertandingan`: mark initialised and stamp status.
 * The score tree itself is written through `replaceSeniPenilaian` / mutators.
 */
export function setSeniInitialised(
  id: number,
  initialised = true,
  database: Db = appDb(),
): PertandinganSeni | undefined {
  return updatePertandinganSeni(id, { is_initialised: initialised ? 1 : 0 }, database)
}

export function setPertandinganSeniStatus(
  id: number,
  status: 'BELUM_DIMULAI' | 'BERJALAN' | 'SELESAI',
  database: Db = appDb(),
): PertandinganSeni | undefined {
  return updatePertandinganSeni(id, { status }, database)
}

/** `setPengumumanSkor`: scalar + full legacy subtree + publish timestamp. */
export function publishSeniScore(
  id: number,
  score: { totalNilai: number; detail: unknown },
  database: Db = appDb(),
): PertandinganSeni | undefined {
  return updatePertandinganSeni(
    id,
    {
      skor_akhir: Math.trunc(score.totalNilai),
      skor_akhir_detail: JSON.stringify(score.detail),
      tanggal_pertandingan: nowStamp(),
    },
    database,
  )
}

export function listSeniPenilaian(
  pertandinganSeniId: number,
  juriNo?: number,
  database: Db = appDb(),
): SeniPenilaian[] {
  const conditions = [eq(seniPenilaian.pertandingan_seni_id, pertandinganSeniId)]
  if (juriNo !== undefined) conditions.push(eq(seniPenilaian.juri_no, juriNo))
  return database
    .select()
    .from(seniPenilaian)
    .where(and(...conditions))
    .orderBy(asc(seniPenilaian.juri_no), asc(seniPenilaian.kind), asc(seniPenilaian.posisi))
    .all()
}

/** Replace one judge's whole score tree (initialisation / reset / bulk edit). */
export function replaceSeniPenilaian(
  pertandinganSeniId: number,
  juriNo: number,
  entries: {
    kind: SeniPenilaian['kind']
    component?: string | null
    value: number
    posisi?: number
  }[],
  database: Db = appDb(),
): SeniPenilaian[] {
  return database.transaction((tx) => {
    tx.delete(seniPenilaian)
      .where(
        and(eq(seniPenilaian.pertandingan_seni_id, pertandinganSeniId), eq(seniPenilaian.juri_no, juriNo)),
      )
      .run()
    return entries.map((entry) =>
      tx
        .insert(seniPenilaian)
        .values({
          pertandingan_seni_id: pertandinganSeniId,
          juri_no: juriNo,
          kind: entry.kind,
          component: entry.component ?? null,
          value: entry.value,
          posisi: entry.posisi ?? 0,
        })
        .returning()
        .get(),
    )
  })
}

/** `input-skor-kemantapan`: set (not append) the juror stability score. */
export function setSeniKemantapan(
  pertandinganSeniId: number,
  juriNo: number,
  value: number,
  database: Db = appDb(),
): SeniPenilaian {
  return database.transaction((tx) => {
    tx.delete(seniPenilaian)
      .where(
        and(
          eq(seniPenilaian.pertandingan_seni_id, pertandinganSeniId),
          eq(seniPenilaian.juri_no, juriNo),
          eq(seniPenilaian.kind, 'kemantapan'),
        ),
      )
      .run()
    return tx
      .insert(seniPenilaian)
      .values({ pertandingan_seni_id: pertandinganSeniId, juri_no: juriNo, kind: 'kemantapan', component: null, value, posisi: 0 })
      .returning()
      .get()
  })
}

/** `input-skor-hukuman`: append `{kategori,nilai}` (-5/-10). */
export function addSeniHukuman(
  pertandinganSeniId: number,
  juriNo: number,
  kategori: string,
  nilai: number,
  database: Db = appDb(),
): SeniPenilaian {
  return database.transaction((tx) => {
    const last = tx
      .select({ posisi: seniPenilaian.posisi })
      .from(seniPenilaian)
      .where(
        and(
          eq(seniPenilaian.pertandingan_seni_id, pertandinganSeniId),
          eq(seniPenilaian.juri_no, juriNo),
          eq(seniPenilaian.kind, 'hukuman'),
        ),
      )
      .orderBy(desc(seniPenilaian.posisi))
      .limit(1)
      .get()
    return tx
      .insert(seniPenilaian)
      .values({
        pertandingan_seni_id: pertandinganSeniId,
        juri_no: juriNo,
        kind: 'hukuman',
        component: kategori,
        value: nilai,
        posisi: (last?.posisi ?? -1) + 1,
      })
      .returning()
      .get()
  })
}

/** `hapus-skor-hukuman`: clears all sanctions for one juror. */
export function clearSeniHukuman(pertandinganSeniId: number, juriNo: number, database: Db = appDb()): void {
  database
    .delete(seniPenilaian)
    .where(
      and(
        eq(seniPenilaian.pertandingan_seni_id, pertandinganSeniId),
        eq(seniPenilaian.juri_no, juriNo),
        eq(seniPenilaian.kind, 'hukuman'),
      ),
    )
    .run()
}

/** `input-skor-pengurangan`: append a -1 per jurus (legacy permits duplicates). */
export function addSeniPengurangan(
  pertandinganSeniId: number,
  juriNo: number,
  nomorJurus: number,
  database: Db = appDb(),
): SeniPenilaian {
  return database.transaction((tx) => {
    const last = tx
      .select({ posisi: seniPenilaian.posisi })
      .from(seniPenilaian)
      .where(
        and(
          eq(seniPenilaian.pertandingan_seni_id, pertandinganSeniId),
          eq(seniPenilaian.juri_no, juriNo),
          eq(seniPenilaian.kind, 'pengurangan'),
        ),
      )
      .orderBy(desc(seniPenilaian.posisi))
      .limit(1)
      .get()
    return tx
      .insert(seniPenilaian)
      .values({
        pertandingan_seni_id: pertandinganSeniId,
        juri_no: juriNo,
        kind: 'pengurangan',
        component: String(nomorJurus),
        value: -1,
        posisi: (last?.posisi ?? -1) + 1,
      })
      .returning()
      .get()
  })
}

/** `input-skor-ganda`: set one of the three ganda component scores. */
export function setSeniGandaNilai(
  pertandinganSeniId: number,
  juriNo: number,
  component: 'serang_bela' | 'kemantapan' | 'penghayatan',
  value: number,
  database: Db = appDb(),
): SeniPenilaian {
  return database.transaction((tx) => {
    tx.delete(seniPenilaian)
      .where(
        and(
          eq(seniPenilaian.pertandingan_seni_id, pertandinganSeniId),
          eq(seniPenilaian.juri_no, juriNo),
          eq(seniPenilaian.kind, 'ganda_nilai'),
          eq(seniPenilaian.component, component),
        ),
      )
      .run()
    return tx
      .insert(seniPenilaian)
      .values({ pertandingan_seni_id: pertandinganSeniId, juri_no: juriNo, kind: 'ganda_nilai', component, value, posisi: 0 })
      .returning()
      .get()
  })
}

/** `input-skor-hukuman-ganda`: increment a positive penalty counter. */
export function incrementSeniGandaHukuman(
  pertandinganSeniId: number,
  juriNo: number,
  component: string,
  database: Db = appDb(),
): SeniPenilaian {
  return database.transaction((tx) => {
    const existing = tx
      .select()
      .from(seniPenilaian)
      .where(
        and(
          eq(seniPenilaian.pertandingan_seni_id, pertandinganSeniId),
          eq(seniPenilaian.juri_no, juriNo),
          eq(seniPenilaian.kind, 'ganda_hukuman'),
          eq(seniPenilaian.component, component),
        ),
      )
      .get()
    if (existing) {
      return tx
        .update(seniPenilaian)
        .set({ value: existing.value + 1 })
        .where(eq(seniPenilaian.id, existing.id))
        .returning()
        .get()
    }
    return tx
      .insert(seniPenilaian)
      .values({
        pertandingan_seni_id: pertandinganSeniId,
        juri_no: juriNo,
        kind: 'ganda_hukuman',
        component,
        value: 1,
        posisi: 0,
      })
      .returning()
      .get()
  })
}

/** `hapus-skor-hukuman-ganda`: zero every ganda penalty counter for a juror. */
export function clearSeniGandaHukuman(pertandinganSeniId: number, juriNo: number, database: Db = appDb()): void {
  database
    .update(seniPenilaian)
    .set({ value: 0 })
    .where(
      and(
        eq(seniPenilaian.pertandingan_seni_id, pertandinganSeniId),
        eq(seniPenilaian.juri_no, juriNo),
        eq(seniPenilaian.kind, 'ganda_hukuman'),
      ),
    )
    .run()
}

/** `set-diskualifikasi`: per-juror DIS flag (legacy kept it only in the JSON). */
export function setSeniJuriDiskualifikasi(
  pertandinganSeniId: number,
  juriNo: number,
  diskualifikasi: boolean,
  database: Db = appDb(),
): void {
  database.transaction((tx) => {
    tx.delete(seniPenilaian)
      .where(
        and(
          eq(seniPenilaian.pertandingan_seni_id, pertandinganSeniId),
          eq(seniPenilaian.juri_no, juriNo),
          eq(seniPenilaian.kind, 'diskualifikasi'),
        ),
      )
      .run()
    if (diskualifikasi) {
      tx.insert(seniPenilaian)
        .values({
          pertandingan_seni_id: pertandinganSeniId,
          juri_no: juriNo,
          kind: 'diskualifikasi',
          component: null,
          value: 1,
          posisi: 0,
        })
        .run()
    }
  })
}

/* ------------------------------------------------------------------------- */
/* Recap: juara per kelas (`RekapService.getRekapJuara`)                      */
/* ------------------------------------------------------------------------- */

/* ------------------------------------------------------------------------- */
/* Settings (global key/value; TEMPLATE_BAGAN / TEMPLATE_TANDING)             */
/* ------------------------------------------------------------------------- */

/* ------------------------------------------------------------------------- */
/* Legacy reference salvage                                                   */
/* ------------------------------------------------------------------------- */


/* ------------------------------------------------------------------------- */
/* Misc helpers used by services                                              */
/* ------------------------------------------------------------------------- */

/**
 * `PertandinganService.getPertandinganStatus`: legacy `{name,value}` dictionary,
 * with an explicit fallback instead of `undefined` (audit 02 §9.15 / 03 §1.4).
 */
const PERTANDINGAN_STATUS_LABELS = {
  BELUM_DIMULAI: 'Belum Dimulai',
  BERJALAN: 'Sedang Berjalan',
  SELESAI: 'Selesai',
} as const

export function pertandinganStatus(status: string): { name: string; value: string } {
  const name = status in PERTANDINGAN_STATUS_LABELS ? (status as keyof typeof PERTANDINGAN_STATUS_LABELS) : 'BELUM_DIMULAI'
  return { name, value: PERTANDINGAN_STATUS_LABELS[name] }
}
