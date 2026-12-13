import { and, asc, eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { jabatan, kategoriSeni, kelas, kontingen, officials, pertandingan, pertandinganSeni, pesilat, pesilatSeni, undian, type Tournament } from '../db/schema'
import { nowStamp } from '../db/time'
import { ApiError } from '../http/errors'
import { kategoriListSchema, type KategoriList, type KategoriResource, type KategoriType, type KategoriWriteBody } from '../../shared/kategori'

const TABLES = { KONTINGEN: kontingen, KELAS: kelas, SENI: kategoriSeni, JABATAN: jabatan }

// The four master tables share id, nama and tournament_id; kategori seni adds jenis.
const tableOf = (type: KategoriType) => TABLES[type] as typeof kontingen

// Every foreign key below cascades, so a category in use must be refused before delete.
const DEPENDENTS: Record<KategoriType, [string, (db: Db, id: number) => unknown][]> = {
  KONTINGEN: [
    ['peserta tanding', (db, id) => db.select({ id: pesilat.id }).from(pesilat).where(eq(pesilat.kontingen_id, id)).get()],
    ['peserta seni', (db, id) => db.select({ id: pesilatSeni.id }).from(pesilatSeni).where(eq(pesilatSeni.kontingen_id, id)).get()],
    ['official', (db, id) => db.select({ id: officials.id }).from(officials).where(eq(officials.kontingen_id, id)).get()],
  ],
  KELAS: [
    ['peserta tanding', (db, id) => db.select({ id: pesilat.id }).from(pesilat).where(eq(pesilat.kelas_id, id)).get()],
    ['undian', (db, id) => db.select({ id: undian.id }).from(undian).where(eq(undian.kelas_id, id)).get()],
    ['pertandingan', (db, id) => db.select({ id: pertandingan.id }).from(pertandingan).where(eq(pertandingan.kelas_id, id)).get()],
  ],
  SENI: [
    ['peserta seni', (db, id) => db.select({ id: pesilatSeni.id }).from(pesilatSeni).where(eq(pesilatSeni.kategori_seni_id, id)).get()],
    ['undian', (db, id) => db.select({ id: undian.id }).from(undian).where(eq(undian.kategori_seni_id, id)).get()],
    ['pertandingan seni', (db, id) => db.select({ id: pertandinganSeni.id }).from(pertandinganSeni).where(eq(pertandinganSeni.kategori_id, id)).get()],
  ],
  JABATAN: [['official', (db, id) => db.select({ id: officials.id }).from(officials).where(eq(officials.jabatan_id, id)).get()]],
}

const SAME_NAME = 'Nama kategori sudah dipakai pada turnamen ini.'

type MasterRow = { id: number; nama: string; jenis?: KategoriResource['jenis'] }

export function listMaster(database: Db, type: KategoriType, tournamentId: number): MasterRow[] {
  const table = tableOf(type)
  return database.select().from(table).where(eq(table.tournament_id, tournamentId)).orderBy(asc(table.id)).all()
}

function findOwned(database: Db, type: KategoriType, id: number, tournamentId: number): MasterRow | undefined {
  const table = tableOf(type)
  return database.select().from(table).where(and(eq(table.id, id), eq(table.tournament_id, tournamentId))).get()
}

function toResource(type: KategoriType, row: MasterRow): KategoriResource {
  return { id: row.id, type, nama: row.nama, jenis: type === 'SENI' ? row.jenis ?? null : null }
}

function rejectDuplicate<T>(write: () => T): T {
  try {
    return write()
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) throw new ApiError('CONFLICT', SAME_NAME)
    throw error
  }
}

export function listCategories(database: Db, tournament: Tournament): KategoriList {
  const group = (type: 'KONTINGEN' | 'KELAS' | 'JABATAN', name: string) => ({
    type,
    name,
    list: listMaster(database, type, tournament.id).map(({ id, nama }) => ({ id, nama })),
  })
  return kategoriListSchema.parse({
    tournament: {
      id: tournament.id,
      nama: tournament.nama,
      tempat: tournament.tempat,
      waktu: tournament.waktu,
      jadwal_generated: tournament.jadwal_generated,
      jadwal_seni_generated: tournament.jadwal_seni_generated,
    },
    typeList: [group('KONTINGEN', 'Kontingen'), group('KELAS', 'Kelas'), group('JABATAN', 'Jabatan')],
    kategoriSeniList: listMaster(database, 'SENI', tournament.id).map(({ id, nama, jenis }) => ({ id, nama, jenis })),
  })
}

export function getCategory(database: Db, tournamentId: number, type: KategoriType, id: number): KategoriResource | null {
  const row = findOwned(database, type, id, tournamentId)
  return row ? toResource(type, row) : null
}

export function createCategory(database: Db, tournamentId: number, body: KategoriWriteBody): KategoriResource {
  const stamp = nowStamp()
  const values = { tournament_id: tournamentId, nama: body.nama, created_at: stamp, updated_at: stamp, ...(body.type === 'SENI' ? { jenis: body.jenis } : {}) }
  const row = rejectDuplicate(() => database.insert(tableOf(body.type)).values(values).returning().get())
  return toResource(body.type, row)
}

export function updateCategory(database: Db, tournamentId: number, type: KategoriType, id: number, body: KategoriWriteBody): KategoriResource | null {
  if (!findOwned(database, type, id, tournamentId)) return null
  const table = tableOf(type)
  const patch = { nama: body.nama, updated_at: nowStamp(), ...(type === 'SENI' ? { jenis: body.jenis } : {}) }
  const row = rejectDuplicate(() => database.update(table).set(patch).where(eq(table.id, id)).returning().get())
  return toResource(type, row)
}

export function deleteCategory(database: Db, tournamentId: number, type: KategoriType, id: number): boolean {
  if (!findOwned(database, type, id, tournamentId)) return false
  const dependent = DEPENDENTS[type].find(([, exists]) => exists(database, id))
  if (dependent) throw new ApiError('CONFLICT', `Kategori masih dipakai oleh data ${dependent[0]} dan tidak dapat dihapus.`)
  const table = tableOf(type)
  database.delete(table).where(eq(table.id, id)).run()
  return true
}
