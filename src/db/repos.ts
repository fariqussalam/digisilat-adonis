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
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import { config } from '../config'
import { db as appDb, transaction as appTransaction, type Db } from './client'
import {
  anggotaSeni,
  eliminasi,
  jabatan,
  kategoriSeni,
  kelas,
  kontingen,
  kualifikasi,
  legacyRef,
  officials,
  pertandingan,
  pertandinganSeni,
  pesertaUndian,
  pesilat,
  pesilatSeni,
  seniPenilaian,
  settings,
  tandingPenilaian,
  tournament,
  undian,
  type AnggotaSeni,
  type Eliminasi,
  type Jabatan,
  type KategoriSeni,
  type Kelas,
  type Kualifikasi,
  type Kontingen,
  type Official,
  type Pertandingan,
  type PertandinganSeni,
  type PesertaUndian,
  type Pesilat,
  type PesilatSeni,
  type SeniPenilaian,
  type Setting,
  type TandingPenilaian,
  type Tournament,
  type Undian,
} from './schema'
import {
  TandingGraph,
  loadJabatanMap,
  loadKelasMap,
  loadKontingenMap,
  loadPesilatRelations,
  type PesertaRoot,
} from './batch'
import { pesilatSnapshot, type PesilatSnapshot } from './snapshots'
import { nowStamp } from './time'

export { nowStamp }

/* ------------------------------------------------------------------------- */
/* Composite row types (legacy `getPesilatTanding` / `getPesilatSeni` shapes) */
/* ------------------------------------------------------------------------- */

/** `PesilatService.getPesilatTanding`: row + full `kelas` + `kontingen` rows. */
export interface PesilatWithRelations extends Pesilat {
  kelas: Kelas | null
  kontingen: Kontingen | null
}

/** `PesilatService.getPesilatSeni`: row + `kategori_seni` + `kontingen`. */
export interface PesilatSeniWithRelations extends PesilatSeni {
  kategori_seni: KategoriSeni | null
  kontingen: Kontingen | null
}

/** `Official` + jabatan + kontingen (`PesilatService.getOfficialList`). */
export interface OfficialWithRelations extends Official {
  jabatan: Jabatan | null
  kontingen: Kontingen | null
}

/* ------------------------------------------------------------------------- */
/* Tournaments                                                                */
/* ------------------------------------------------------------------------- */

/** `TournamentHelper`: the single `is_active = 1` row (partial unique index). */
export function findActiveTournament(database: Db = appDb()): Tournament | undefined {
  return database.select().from(tournament).where(eq(tournament.is_active, 1)).get()
}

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
      is_active: 0,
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

/**
 * `TournamentService.activateTournament`: exactly one active row.
 * Legacy did two unguarded statements; here the swap is one transaction.
 */
export function activateTournament(id: number, database: Db = appDb()): void {
  database.transaction((tx) => {
    tx.update(tournament).set({ is_active: 0, updated_at: nowStamp() }).where(eq(tournament.is_active, 1)).run()
    tx.update(tournament).set({ is_active: 1, updated_at: nowStamp() }).where(eq(tournament.id, id)).run()
  })
}

export function deactivateTournaments(database: Db = appDb()): void {
  database.update(tournament).set({ is_active: 0, updated_at: nowStamp() }).where(eq(tournament.is_active, 1)).run()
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
export function findKelasByNama(tournamentId: number, nama: string, database: Db = appDb()): Kelas | undefined {
  return database
    .select()
    .from(kelas)
    .where(and(eq(kelas.tournament_id, tournamentId), eq(kelas.nama, nama)))
    .get()
}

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

export function findKontingenByNama(tournamentId: number, nama: string, database: Db = appDb()): Kontingen | undefined {
  return database
    .select()
    .from(kontingen)
    .where(and(eq(kontingen.tournament_id, tournamentId), eq(kontingen.nama, nama)))
    .get()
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
 * `KategoriController.index` rendered (`fixtures/legacy/services/kategori-list.json`).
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

/** `PesilatService.getPesilatTanding` — the payload snapshot builder. */
export function findPesilatWithRelations(id: number, database: Db = appDb()): PesilatWithRelations | null {
  const row = findPesilat(id, database)
  if (!row) return null
  const kelasRow = findKelas(row.kelas_id, database) ?? null
  const kontingenRow = row.kontingen_id === null ? null : findKontingen(row.kontingen_id, database) ?? null
  return { ...row, kelas: kelasRow, kontingen: kontingenRow }
}

/**
 * `PesilatService.getPesilatTandingList` (ungrouped rows + relations).
 *
 * Batched: the legacy list issued one kelas + one kontingen query per athlete
 * (the `/peserta/tanding` N+1), now one `IN (...)` per relation for the page.
 */
export function listPesilatWithRelations(tournamentId: number, database: Db = appDb()): PesilatWithRelations[] {
  const rows = listPesilat({ tournamentId }, database)
  const relations = loadPesilatRelations(
    rows.map((row) => row.id),
    database,
  ).rows
  const result: PesilatWithRelations[] = []
  for (const row of rows) {
    const relation = relations.get(row.id)
    if (!relation) continue
    result.push(relation as PesilatWithRelations)
  }
  return result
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
export function findPesilatSeniWithRelations(id: number, database: Db = appDb()): PesilatSeniWithRelations | null {
  const row = findPesilatSeni(id, database)
  if (!row) return null
  return {
    ...row,
    kategori_seni: findKategoriSeni(row.kategori_seni_id, database) ?? null,
    kontingen: row.kontingen_id === null ? null : findKontingen(row.kontingen_id, database) ?? null,
  }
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

/** `anggota_seni` was dead in legacy; used for ganda=2 / regu=3 member names. */
export function listAnggotaSeni(pesilatSeniId: number, database: Db = appDb()): AnggotaSeni[] {
  return database
    .select()
    .from(anggotaSeni)
    .where(eq(anggotaSeni.pesilat_seni_id, pesilatSeniId))
    .orderBy(asc(anggotaSeni.urutan))
    .all()
}

/** Replace a team entry's member list atomically (urutan 1..n). */
export function replaceAnggotaSeni(
  pesilatSeniId: number,
  names: string[],
  database: Db = appDb(),
): AnggotaSeni[] {
  const stamp = nowStamp()
  return database.transaction((tx) => {
    tx.delete(anggotaSeni).where(eq(anggotaSeni.pesilat_seni_id, pesilatSeniId)).run()
    return names.map((nama, index) =>
      tx
        .insert(anggotaSeni)
        .values({ pesilat_seni_id: pesilatSeniId, nama, urutan: index + 1, created_at: stamp, updated_at: stamp })
        .returning()
        .get(),
    )
  })
}

/* ------------------------------------------------------------------------- */
/* Officials                                                                  */
/* ------------------------------------------------------------------------- */

export function listOfficials(tournamentId: number, database: Db = appDb()): Official[] {
  return database
    .select()
    .from(officials)
    .where(eq(officials.tournament_id, tournamentId))
    .orderBy(asc(officials.id))
    .all()
}

export function findOfficial(id: number, database: Db = appDb()): Official | undefined {
  return database.select().from(officials).where(eq(officials.id, id)).get()
}

/**
 * `PesilatService.getOfficialList` — row + `jabatan` + `kontingen`, batched
 * (the legacy list issued two lookups per official).
 */
export function listOfficialsWithRelations(tournamentId: number, database: Db = appDb()): OfficialWithRelations[] {
  const rows = listOfficials(tournamentId, database)
  const jabatanMap = loadJabatanMap(
    rows.map((row) => row.jabatan_id).filter((id): id is number => id !== null),
    database,
  )
  const kontingenMap = loadKontingenMap(
    rows.map((row) => row.kontingen_id).filter((id): id is number => id !== null),
    database,
  )
  return rows.map((row) => ({
    ...row,
    jabatan: row.jabatan_id === null ? null : jabatanMap.get(row.jabatan_id) ?? null,
    kontingen: row.kontingen_id === null ? null : kontingenMap.get(row.kontingen_id) ?? null,
  }))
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

export function deleteUndian(id: number, database: Db = appDb()): boolean {
  return database.delete(undian).where(eq(undian.id, id)).returning({ id: undian.id }).get() !== undefined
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

export function addPesertaUndian(
  input: {
    undian_id: number
    nomor_undian: number
    pesilat_id?: number | null
    pesilat_seni_id?: number | null
  },
  database: Db = appDb(),
): PesertaUndian {
  const stamp = nowStamp()
  return database
    .insert(pesertaUndian)
    .values({
      created_at: stamp,
      updated_at: stamp,
      ...input,
      pesilat_id: input.pesilat_id ?? null,
      pesilat_seni_id: input.pesilat_seni_id ?? null,
    })
    .returning()
    .get()
}

export function deletePesertaUndian(id: number, database: Db = appDb()): boolean {
  return database.delete(pesertaUndian).where(eq(pesertaUndian.id, id)).returning({ id: pesertaUndian.id }).get() !== undefined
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

export function listKualifikasi(pertandinganId: number, database: Db = appDb()): Kualifikasi | undefined {
  return database.select().from(kualifikasi).where(eq(kualifikasi.pertandingan_id, pertandinganId)).get()
}

export function listEliminasi(pertandinganId: number, database: Db = appDb()): Eliminasi | undefined {
  return database.select().from(eliminasi).where(eq(eliminasi.pertandingan_id, pertandinganId)).get()
}

/** All child matches feeding a bracket match (`eliminasi.pemenang_a/b_id`). */
export function listFeederMatches(pertandinganId: number, database: Db = appDb()): Pertandingan[] {
  const row = listEliminasi(pertandinganId, database)
  if (!row) return []
  return [row.pemenang_a_id, row.pemenang_b_id]
    .map((id) => findPertandingan(id, database))
    .filter((match): match is Pertandingan => Boolean(match))
}

export function createPertandingan(
  input: {
    tournament_id: number
    kelas_id: number
    jenis: 'KUALIFIKASI' | 'ELIMINASI'
    ronde: number
    nomor_partai?: string | null
    nomor_gelanggang?: number | null
    skor_ronde?: number
    slot?: number | null
    undian_id?: number | null
  },
  database: Db = appDb(),
): Pertandingan {
  const stamp = nowStamp()
  return database
    .insert(pertandingan)
    .values({
      created_at: stamp,
      updated_at: stamp,
      status: 'BELUM_DIMULAI',
      skor_ronde: 1,
      ...input,
      nomor_partai: input.nomor_partai ?? null,
      nomor_gelanggang: input.nomor_gelanggang ?? null,
      slot: input.slot ?? null,
      undian_id: input.undian_id ?? null,
    })
    .returning()
    .get()
}

/** `JadwalTandingController`: schedule/un-schedule a match. */
export function updatePertandinganSchedule(
  id: number,
  patch: { nomor_gelanggang?: number | null; nomor_partai?: string | null; tanggal_pertandingan?: string | null },
  database: Db = appDb(),
): Pertandingan | undefined {
  return database
    .update(pertandingan)
    .set({ ...patch, updated_at: nowStamp() })
    .where(eq(pertandingan.id, id))
    .returning()
    .get()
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

/**
 * `pengumumanPemenang`: canonical reason + the raw label legacy stored/printed.
 * `skor_merah`/`skor_biru` stay separate from the winner (audit 03 §8.3.6).
 */
export function setPertandinganWinner(
  id: number,
  result: {
    pemenang: 'MERAH' | 'BIRU' | '-' | null
    alasan_kemenangan?: string | null
    alasan_kemenangan_label?: string | null
    skor_merah?: number | null
    skor_biru?: number | null
    tanggal_pertandingan?: string | null
  },
  database: Db = appDb(),
): Pertandingan | undefined {
  return updatePertandingan(
    id,
    {
      pemenang: result.pemenang,
      alasan_kemenangan: (result.alasan_kemenangan ?? null) as Pertandingan['alasan_kemenangan'],
      alasan_kemenangan_label: result.alasan_kemenangan_label ?? null,
      skor_merah: result.skor_merah ?? null,
      skor_biru: result.skor_biru ?? null,
      tanggal_pertandingan: result.tanggal_pertandingan ?? null,
      status: 'SELESAI',
    },
    database,
  )
}

/** `kontrol-ronde`: clamp to 1..3 like `TandingService.kontrolRonde`. */
export function setScoringRound(id: number, ronde: number, database: Db = appDb()): Pertandingan | undefined {
  const clamped = Math.min(3, Math.max(1, Math.trunc(ronde)))
  return updatePertandingan(id, { skor_ronde: clamped }, database)
}

/** `pengumumanPemenangBaru` tie-break list (`[{nomor_juri,pemenang}]`). */
export function setHasilSeri(
  id: number,
  hasil: { nomor_juri: string; pemenang: 'merah' | 'biru' }[] | null,
  database: Db = appDb(),
): Pertandingan | undefined {
  return updatePertandingan(id, { hasil_seri: hasil === null ? null : JSON.stringify(hasil) }, database)
}

/** Round-1 child row (`KUALIFIKASI`): red/blue are **pesilat** ids, NULL = BYE. */
export function createKualifikasi(
  input: { pertandingan_id: number; merah_id?: number | null; biru_id?: number | null },
  database: Db = appDb(),
): Kualifikasi {
  const stamp = nowStamp()
  return database
    .insert(kualifikasi)
    .values({
      pertandingan_id: input.pertandingan_id,
      merah_id: input.merah_id ?? null,
      biru_id: input.biru_id ?? null,
      created_at: stamp,
      updated_at: stamp,
    })
    .returning()
    .get()
}

/** Round >=2 child row (`ELIMINASI`): the two feeder **pertandingan** ids. */
export function createEliminasi(
  input: { pertandingan_id: number; pemenang_a_id: number; pemenang_b_id: number },
  database: Db = appDb(),
): Eliminasi {
  const stamp = nowStamp()
  return database
    .insert(eliminasi)
    .values({ ...input, created_at: stamp, updated_at: stamp })
    .returning()
    .get()
}

/** Persist bracket links on the match row (mirrors `eliminasi` for fast reads). */
export function setBracketLinks(
  pertandinganId: number,
  feederAId: number | null,
  feederBId: number | null,
  database: Db = appDb(),
): Pertandingan | undefined {
  return updatePertandingan(pertandinganId, { feeder_a_id: feederAId, feeder_b_id: feederBId }, database)
}

/** Persist the resolved participants on the match row (`peserta_*` columns). */
export function setPertandinganPeserta(
  pertandinganId: number,
  peserta: { merah?: number | null; biru?: number | null },
  database: Db = appDb(),
): Pertandingan | undefined {
  return updatePertandingan(
    pertandinganId,
    {
      peserta_merah_id: peserta.merah ?? null,
      peserta_biru_id: peserta.biru ?? null,
    },
    database,
  )
}

/** Drop a match's bracket child row before regenerating (transactional callers). */
export function deleteBracketChild(pertandinganId: number, database: Db = appDb()): void {
  database.transaction((tx) => {
    tx.delete(kualifikasi).where(eq(kualifikasi.pertandingan_id, pertandinganId)).run()
    tx.delete(eliminasi).where(eq(eliminasi.pertandingan_id, pertandinganId)).run()
  })
}

export function deletePertandingan(id: number, database: Db = appDb()): boolean {
  return database.delete(pertandingan).where(eq(pertandingan.id, id)).returning({ id: pertandingan.id }).get() !== undefined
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

export function deleteTandingPenilaian(id: number, database: Db = appDb()): boolean {
  return database.delete(tandingPenilaian).where(eq(tandingPenilaian.id, id)).returning({ id: tandingPenilaian.id }).get() !== undefined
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

/** Replace one judge's score list (used by tests / bulk correction). */
export function replaceTandingPenilaian(
  pertandinganId: number,
  juriNo: number,
  entries: {
    sudut: 'merah' | 'biru'
    ronde: number
    indikator?: '+' | '-' | null
    nilai: number
    nilaiString?: number | string | null
  }[],
  database: Db = appDb(),
): TandingPenilaian[] {
  return database.transaction((tx) => {
    tx.delete(tandingPenilaian)
      .where(and(eq(tandingPenilaian.pertandingan_id, pertandinganId), eq(tandingPenilaian.juri_no, juriNo)))
      .run()
    return entries.map((entry, posisi) =>
      tx
        .insert(tandingPenilaian)
        .values({
          pertandingan_id: pertandinganId,
          juri_no: juriNo,
          sudut: entry.sudut,
          ronde: Math.min(3, Math.max(1, Math.trunc(entry.ronde))),
          indikator: entry.indikator ?? null,
          nilai: entry.nilai,
          nilai_string:
            entry.nilaiString === undefined || entry.nilaiString === null ? null : JSON.stringify(entry.nilaiString),
          posisi,
        })
        .returning()
        .get(),
    )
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

export function findPertandinganSeniAktif(
  nomorPool: number,
  tournamentId: number,
  database: Db = appDb(),
): PertandinganSeni | undefined {
  return database
    .select()
    .from(pertandinganSeni)
    .where(
      and(
        eq(pertandinganSeni.tournament_id, tournamentId),
        eq(pertandinganSeni.nomor_pool, nomorPool),
        eq(pertandinganSeni.status, 'BERJALAN'),
      ),
    )
    .get()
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

export function setSeniDiskualifikasi(
  id: number,
  diskualifikasi: boolean,
  database: Db = appDb(),
): PertandinganSeni | undefined {
  return updatePertandinganSeni(id, { diskualifikasi: diskualifikasi ? 1 : 0 }, database)
}

export function deletePertandinganSeni(id: number, database: Db = appDb()): boolean {
  return database.delete(pertandinganSeni).where(eq(pertandinganSeni.id, id)).returning({ id: pertandinganSeni.id }).get() !== undefined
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

export function addSeniPenilaian(
  input: {
    pertandingan_seni_id: number
    juri_no: number
    kind: SeniPenilaian['kind']
    component?: string | null
    value: number
    posisi?: number
  },
  database: Db = appDb(),
): SeniPenilaian {
  if (input.juri_no < 1 || input.juri_no > config.scoring.seniJurors) {
    throw new Error(`nomorJuri out of range (1..${config.scoring.seniJurors}): ${input.juri_no}`)
  }
  return database
    .insert(seniPenilaian)
    .values({
      pertandingan_seni_id: input.pertandingan_seni_id,
      juri_no: input.juri_no,
      kind: input.kind,
      component: input.component ?? null,
      value: input.value,
      posisi: input.posisi ?? 0,
    })
    .returning()
    .get()
}

export function deleteSeniPenilaian(id: number, database: Db = appDb()): boolean {
  return database.delete(seniPenilaian).where(eq(seniPenilaian.id, id)).returning({ id: seniPenilaian.id }).get() !== undefined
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

export interface JuaraEntry {
  nomorJuara: 1 | 2 | 3
  pesilat: PesilatSnapshot | { isBye: true }
}

export interface RekapJuara {
  kelas: Kelas
  tournament: Tournament
  juaraList: JuaraEntry[]
  juara1?: JuaraEntry
  juara2?: JuaraEntry
  juara3: JuaraEntry[]
}

/** Result of a recap lookup: the legacy object, or the legacy `{}` failure. */
export type RekapJuaraResult = RekapJuara | Record<string, never>

/** Batched recap context for a whole tournament (one graph for every class). */
export interface RekapJuaraBatch {
  /** Kelas rows keyed by id (missing id = the class was deleted). */
  kelases: Map<number, Kelas>
  tournament: Tournament | undefined
  /** One legacy result per requested kelas id (`{}` = legacy failure mode). */
  results: Map<number, RekapJuaraResult>
}

/**
 * `RekapService.getRekapJuara(kelas_id, tournament_id)` for many classes at
 * once.
 *
 * The legacy implementation re-read the whole bracket for **every** class
 * (audit 03 §11: per-match kelas/child/feeder/pesilat/kontingen walk), so
 * `rekap-medali` over N classes issued thousands of statements. This loads the
 * tournament's matches + child rows + participant relations once
 * (`TandingGraph`, ~9 statements) and then reproduces the legacy algorithm
 * purely in memory. The per-class result is byte-identical — verified by
 * `tests/domain/schedule/rekap.test.ts` against
 * `fixtures/legacy/services/rekap-juara-kelas-3.json` and the HTML gate.
 */
export function getRekapJuaraBatch(
  kelasIds: readonly number[],
  tournamentId: number,
  database: Db = appDb(),
): RekapJuaraBatch {
  const unique = [...new Set(kelasIds)]
  const kelases = new Map<number, Kelas>()
  const results = new Map<number, RekapJuaraResult>()
  const tournamentRow = findTournament(tournamentId, database)

  if (unique.length === 0) return { kelases, tournament: tournamentRow, results }

  type KelasMap = ReturnType<typeof loadKelasMap>
  const kelasMap: KelasMap = loadKelasMap(unique, database)
  for (const kelasId of unique) {
    const row = kelasMap.get(kelasId) ?? null
    if (row) kelases.set(kelasId, row)
  }
  if (!tournamentRow) {
    for (const kelasId of unique) results.set(kelasId, {})
    return { kelases, tournament: tournamentRow, results }
  }

  // One scan of the tournament bracket; per-class grouping happens in memory so
  // the per-(kelas,ronde) row order is still ascending id (the order the legacy
  // indexed query returned).
  const matchRows = database
    .select()
    .from(pertandingan)
    .where(eq(pertandingan.tournament_id, tournamentId))
    .orderBy(asc(pertandingan.id))
    .all()
  const matchesByKelas = new Map<number, Pertandingan[]>()
  for (const row of matchRows) {
    const list = matchesByKelas.get(row.kelas_id)
    if (list) list.push(row)
    else matchesByKelas.set(row.kelas_id, [row])
  }

  const graph = new TandingGraph(database)
  graph.addMatches(matchRows)
  graph.ensureClosure(matchRows.map((row) => row.id))
  graph.preloadParticipants()

  for (const kelasId of unique) {
    const kelasRow = kelases.get(kelasId)
    if (!kelasRow) {
      results.set(kelasId, {})
      continue
    }
    results.set(
      kelasId,
      buildRekapJuara(kelasRow, tournamentRow, matchesByKelas.get(kelasId) ?? [], graph),
    )
  }
  return { kelases, tournament: tournamentRow, results }
}

/**
 * The legacy per-class algorithm over already-loaded bracket data.
 *
 * Champion = final winner; runner-up = other finalist; bronze = both semifinal
 * losers (legacy only materialises this for n >= 5 — reproduced as-is; the
 * seeded kelas 3 has two round-1 KUALIFIKASI matches and no ELIMINASI semi, so
 * `juara3` is `[]` exactly like `rekap-juara-kelas-3.json`).
 *
 * Legacy wrapped everything in `try { … } catch { return {} }`; that behaviour
 * is preserved for missing/broken brackets (never a crash on a seeded row).
 */
function buildRekapJuara(
  kelasRow: Kelas,
  tournamentRow: Tournament,
  matches: readonly Pertandingan[],
  graph: TandingGraph,
): RekapJuaraResult {
  // Legacy takes the two highest distinct bracket rounds. With fewer than two
  // rounds it crashed on `rondeSemiFinal.ronde` ⇒ `{}` via the catch block.
  const rounds = [...new Set(matches.map((match) => match.ronde))].sort((a, b) => b - a).slice(0, 2)
  if (rounds.length < 2) return {}

  const finalRound = rounds[0]!
  const semiRound = rounds[1]!
  const matchesInRound = (ronde: number) => matches.filter((match) => match.ronde === ronde)

  const finalMatch = matchesInRound(finalRound)[0]
  if (!finalMatch) return {}
  const finalEliminasi = graph.eliminasiFor(finalMatch.id)
  if (!finalEliminasi) return {}
  const merahFinal = graph.resolveRoot(finalEliminasi.pemenang_a_id)
  const biruFinal = graph.resolveRoot(finalEliminasi.pemenang_b_id)
  if (merahFinal === null || biruFinal === null) return {}

  const toEntry = (root: PesertaRoot): JuaraEntry['pesilat'] =>
    root && 'isBye' in root ? { isBye: true } : graph.snapshot(root!)

  const juaraList: JuaraEntry[] = []
  if (finalMatch.pemenang === 'MERAH') {
    juaraList.push({ nomorJuara: 1, pesilat: toEntry(merahFinal) })
    juaraList.push({ nomorJuara: 2, pesilat: toEntry(biruFinal) })
  } else if (finalMatch.pemenang === 'BIRU') {
    juaraList.push({ nomorJuara: 1, pesilat: toEntry(biruFinal) })
    juaraList.push({ nomorJuara: 2, pesilat: toEntry(merahFinal) })
  }

  // Legacy only inspects semifinal matches that have an ELIMINASI child row.
  const semifinalists: PesertaRoot[] = []
  for (const semiFinal of matchesInRound(semiRound)) {
    const eliminasiRow = graph.eliminasiFor(semiFinal.id)
    if (!eliminasiRow) continue
    const merah = graph.resolveRoot(eliminasiRow.pemenang_a_id)
    const biru = graph.resolveRoot(eliminasiRow.pemenang_b_id)
    semifinalists.push(merah)
    semifinalists.push(biru)
  }

  const finalistIds = new Set<number>()
  for (const root of [merahFinal, biruFinal]) {
    if (root && !('isBye' in root)) finalistIds.add(root.id)
  }
  for (const semifinalist of semifinalists) {
    // Legacy `if (sm.id)` skipped the `{isBye:true}` sentinel.
    if (!semifinalist || 'isBye' in semifinalist) continue
    if (!finalistIds.has(semifinalist.id)) {
      juaraList.push({ nomorJuara: 3, pesilat: graph.snapshot(semifinalist) })
    }
  }

  return {
    kelas: kelasRow,
    tournament: tournamentRow,
    juaraList,
    juara1: juaraList.find((entry) => entry.nomorJuara === 1),
    juara2: juaraList.find((entry) => entry.nomorJuara === 2),
    juara3: juaraList.filter((entry) => entry.nomorJuara === 3),
  }
}

/**
 * `RekapService.getRekapJuara(kelas_id, tournament_id)` for one class — the
 * legacy entry point, backed by the batched loader.
 */
export function getRekapJuara(
  kelasId: number,
  tournamentId: number,
  database: Db = appDb(),
): RekapJuaraResult {
  return getRekapJuaraBatch([kelasId], tournamentId, database).results.get(kelasId) ?? {}
}

/* ------------------------------------------------------------------------- */
/* Settings (global key/value; TEMPLATE_BAGAN / TEMPLATE_TANDING)             */
/* ------------------------------------------------------------------------- */

export function listSettings(database: Db = appDb()): Setting[] {
  return database.select().from(settings).orderBy(asc(settings.id)).all()
}

export function getSetting(settingType: string, database: Db = appDb()): string | null {
  return database.select().from(settings).where(eq(settings.setting_type, settingType)).get()?.setting_value ?? null
}

/** `Setting.findBy('setting_type', …)` returned the first duplicate; unique now. */
export function getSettingJson<T = unknown>(settingType: string, database: Db = appDb()): T | null {
  const value = getSetting(settingType, database)
  if (value === null) return null
  try {
    return JSON.parse(value) as T
  } catch {
    return null
  }
}

export function setSetting(settingType: string, value: string, database: Db = appDb()): Setting {
  const stamp = nowStamp()
  const existing = database.select().from(settings).where(eq(settings.setting_type, settingType)).get()
  if (existing) {
    return database
      .update(settings)
      .set({ setting_value: value, updated_at: stamp })
      .where(eq(settings.id, existing.id))
      .returning()
      .get()
  }
  return database
    .insert(settings)
    .values({ setting_type: settingType, setting_value: value, created_at: stamp, updated_at: stamp })
    .returning()
    .get()
}

/* ------------------------------------------------------------------------- */
/* Legacy reference salvage                                                   */
/* ------------------------------------------------------------------------- */

/**
 * Read a value the frozen payload still expects even though the parent row was
 * hard-deleted (e.g. `kontingen#5.tournament_id = 3`). The clean FK graph keeps
 * the reference NULL; the payload composer prints the legacy value.
 */
export function getLegacyRef(entity: string, rowId: number, field: string, database: Db = appDb()): number | null {
  return (
    database
      .select({ value: legacyRef.value })
      .from(legacyRef)
      .where(and(eq(legacyRef.entity, entity), eq(legacyRef.row_id, rowId), eq(legacyRef.field, field)))
      .get()?.value ?? null
  )
}

export function setLegacyRef(entity: string, rowId: number, field: string, value: number, database: Db = appDb()): void {
  database
    .insert(legacyRef)
    .values({ entity, row_id: rowId, field, value })
    .onConflictDoUpdate({ target: [legacyRef.entity, legacyRef.row_id, legacyRef.field], set: { value } })
    .run()
}

/** Kontingen row with the legacy `tournament_id` restored for JSON payloads. */
export function kontingenForPayload(id: number, database: Db = appDb()): Record<string, unknown> | null {
  const row = findKontingen(id, database)
  if (!row) return null
  const legacyTournamentId = getLegacyRef('kontingen', row.id, 'tournament_id', database)
  return { ...row, tournament_id: legacyTournamentId ?? row.tournament_id }
}

/* ------------------------------------------------------------------------- */
/* Misc helpers used by services                                              */
/* ------------------------------------------------------------------------- */

/**
 * `PertandinganService.findRootPertandingan`: resolve a feeder match down to the
 * actual red/blue participant snapshot, including the legacy `{isBye:true}`
 * sentinel for a double-null KUALIFIKASI row.
 */
export function findRootPertandingan(
  pertandinganId: number,
  database: Db = appDb(),
): PesilatWithRelations | { isBye: true } | null {
  const match = findPertandingan(pertandinganId, database)
  if (!match) return null
  if (match.jenis === 'ELIMINASI') {
    const child = listEliminasi(match.id, database)
    if (!child) return null
    if (match.pemenang === 'MERAH') return findRootPertandingan(child.pemenang_a_id, database)
    if (match.pemenang === 'BIRU') return findRootPertandingan(child.pemenang_b_id, database)
    return null
  }
  const child = listKualifikasi(match.id, database)
  if (!child) return null
  if (child.merah_id === null && child.biru_id === null) return { isBye: true }
  if (match.pemenang === 'MERAH') return child.merah_id === null ? null : findPesilatWithRelations(child.merah_id, database)
  if (match.pemenang === 'BIRU') return child.biru_id === null ? null : findPesilatWithRelations(child.biru_id, database)
  return null
}

/**
 * `TandingService.getPesertaPertandingan`.
 *
 * KUALIFIKASI: two pesilat ids (NULL = BYE, both NULL = phantom match → both
 * null). ELIMINASI: recursively resolved feeder winners; a double-null KUALIFIKASI
 * feeder yields the legacy `{isBye:true}` sentinel, which the frozen payload
 * carries verbatim (audit 02 §6.5 / audit 03 §7).
 */
export type PesertaPertandingan = PesilatWithRelations | { isBye: true } | null

export function pesertaPertandingan(
  pertandingan: Pertandingan,
  database: Db = appDb(),
): { merah: PesertaPertandingan; biru: PesertaPertandingan } {
  if (pertandingan.jenis === 'KUALIFIKASI') {
    const child = listKualifikasi(pertandingan.id, database)
    return {
      merah: child?.merah_id == null ? null : findPesilatWithRelations(child.merah_id, database),
      biru: child?.biru_id == null ? null : findPesilatWithRelations(child.biru_id, database),
    }
  }
  const child = listEliminasi(pertandingan.id, database)
  return {
    merah: child ? findRootPertandingan(child.pemenang_a_id, database) : null,
    biru: child ? findRootPertandingan(child.pemenang_b_id, database) : null,
  }
}

/**
 * `PertandinganService.getPertandinganStatus`: legacy `{name,value}` dictionary,
 * with an explicit fallback instead of `undefined` (audit 02 §9.15 / 03 §1.4).
 */
export const PERTANDINGAN_STATUS_LABELS = {
  BELUM_DIMULAI: 'Belum Dimulai',
  BERJALAN: 'Sedang Berjalan',
  SELESAI: 'Selesai',
} as const

export function pertandinganStatus(status: string): { name: string; value: string } {
  const name = status in PERTANDINGAN_STATUS_LABELS ? (status as keyof typeof PERTANDINGAN_STATUS_LABELS) : 'BELUM_DIMULAI'
  return { name, value: PERTANDINGAN_STATUS_LABELS[name] }
}

/** Number of matches that exist for a class (used by rekap guards). */
export function countPertandingan(tournamentId: number, kelasId: number, database: Db = appDb()): number {
  return (
    database
      .select({ n: sql<number>`count(*)` })
      .from(pertandingan)
      .where(and(eq(pertandingan.tournament_id, tournamentId), eq(pertandingan.kelas_id, kelasId)))
      .get()?.n ?? 0
  )
}

/** Re-exported schema tables for callers that need ad-hoc Drizzle queries. */
export {
  anggotaSeni,
  eliminasi,
  jabatan,
  kategoriSeni,
  kelas,
  kontingen,
  kualifikasi,
  officials,
  pertandingan,
  pertandinganSeni,
  pesertaUndian,
  pesilat,
  pesilatSeni,
  seniPenilaian,
  settings,
  tandingPenilaian,
  tournament,
  undian,
}

/** Grouped facade (handy for services that prefer `repo.tournament.find`). */
export const repo = {
  tournament: { findActive: findActiveTournament, list: listTournaments, find: findTournament, create: createTournament, update: updateTournament, remove: deleteTournament, activate: activateTournament },
  kelas: { list: listKelas, find: findKelas, findByNama: findKelasByNama, create: createKelas, update: updateKelas, remove: deleteKelas },
  kategoriSeni: { list: listKategoriSeni, find: findKategoriSeni, create: createKategoriSeni, update: updateKategoriSeni, remove: deleteKategoriSeni },
  kontingen: { list: listKontingen, find: findKontingen, findByNama: findKontingenByNama, create: createKontingen, update: updateKontingen, remove: deleteKontingen, forPayload: kontingenForPayload },
  jabatan: { list: listJabatan, find: findJabatan, create: createJabatan, update: updateJabatan, remove: deleteJabatan },
  pesilat: { list: listPesilat, find: findPesilat, findWithRelations: findPesilatWithRelations, create: createPesilat, update: updatePesilat, remove: deletePesilat },
  pesilatSeni: { list: listPesilatSeni, find: findPesilatSeni, findWithRelations: findPesilatSeniWithRelations, create: createPesilatSeni, update: updatePesilatSeni, remove: deletePesilatSeni, anggota: listAnggotaSeni, replaceAnggota: replaceAnggotaSeni },
  officials: { list: listOfficials, find: findOfficial, listWithRelations: listOfficialsWithRelations, create: createOfficial, update: updateOfficial, remove: deleteOfficial },
  undian: { list: listUndian, find: findUndian, findTanding: findUndianTanding, findSeni: findUndianSeni, findOrCreateTanding: findOrCreateUndianTanding, findOrCreateSeni: findOrCreateUndianSeni, create: createUndian, update: updateUndian, setLocked: setUndianLocked, remove: deleteUndian, peserta: listPesertaUndian, replacePeserta: replacePesertaUndian },
  pertandingan: { list: listPertandingan, find: findPertandingan, create: createPertandingan, update: updatePertandingan, remove: deletePertandingan, kualifikasi: listKualifikasi, eliminasi: listEliminasi, createKualifikasi, createEliminasi, setBracketLinks, setPeserta: setPertandinganPeserta, finalists: listFeederMatches, status: setPertandinganStatus, winner: setPertandinganWinner, setScoringRound, scores: listTandingPenilaian, addScore: addTandingPenilaian, deleteScore: deleteTandingPenilaian },
  pertandinganSeni: { list: listPertandinganSeni, find: findPertandinganSeni, findActive: findPertandinganSeniAktif, create: createPertandinganSeni, update: updatePertandinganSeni, remove: deletePertandinganSeni, status: setPertandinganSeniStatus, publish: publishSeniScore, scores: listSeniPenilaian },
  kategori: { list: listKategori },
  rekap: { juara: getRekapJuara },
  settings: { list: listSettings, get: getSetting, getJson: getSettingJson, set: setSetting },
  scores: {
    tanding: addTandingPenilaian,
    seni: addSeniPenilaian,
  },
} as const
