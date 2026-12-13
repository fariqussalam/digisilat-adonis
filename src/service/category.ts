import { eq } from 'drizzle-orm'
import { db as appDb, type Db } from '../db/client'
import {
  createJabatan,
  createKategoriSeni,
  createKelas,
  createKontingen,
  deleteJabatan,
  deleteKategoriSeni,
  deleteKelas,
  deleteKontingen,
  findJabatan,
  findKategoriSeni,
  findKelas,
  findKontingen,
  listJabatan,
  listKategori,
  listKategoriSeni,
  updateJabatan,
  updateKategoriSeni,
  updateKelas,
  updateKontingen,
  type KategoriGroup,
} from '../db/repos'
import {
  officials,
  pertandingan,
  pertandinganSeni,
  pesilat,
  pesilatSeni,
  undian,
  type Jabatan,
  type KategoriSeni,
  type Kelas,
  type Kontingen,
  type Tournament,
} from '../db/schema'
import {
  kategoriListSchema,
  type KategoriList,
  type KategoriResource,
  type KategoriWriteBody,
} from '../../shared/kategori'
import { ApiError } from '../http/errors'

export type KategoriType = 'KONTINGEN' | 'KELAS' | 'SENI' | 'JABATAN'

type KategoriRow = Kontingen | Kelas | KategoriSeni | Jabatan

export interface KategoriTypeGroup {
  type: KategoriType
  name: string
  list?: KategoriRow[]
}

export function getKategoriList(
  tournamentId: number,
  database: Db = appDb(),
): [KategoriGroup<Kontingen>, KategoriGroup<Kelas>] {
  return listKategori(tournamentId, database)
}

function getKategoriSeniList(tournamentId: number, database: Db = appDb()): KategoriSeni[] {
  return listKategoriSeni(tournamentId, database)
}

export function getKategoriListByType(
  type: string | null | undefined,
  tournamentId: number,
  database: Db = appDb(),
): KategoriRow[] {
  switch (type) {
    case 'KONTINGEN':
      return listKategori(tournamentId, database)[0].list
    case 'KELAS':
      return listKategori(tournamentId, database)[1].list
    case 'SENI':
      return listKategoriSeni(tournamentId, database)
    case 'JABATAN':
      return listJabatan(tournamentId, database)
    default:
      throw new Error(`unknown kategori type: ${String(type)}`)
  }
}

export function getKelasList(tournamentId: number, database: Db = appDb()): Kelas[] {
  return listKategori(tournamentId, database)[1].list
}

export function getKontingenList(tournamentId: number, database: Db = appDb()): Kontingen[] {
  return listKategori(tournamentId, database)[0].list
}

class KategoriInUseError extends Error {
  readonly type: KategoriType
  readonly id: number
  readonly dependent: string

  constructor(type: KategoriType, id: number, dependent: string) {
    super(`Kategori masih dipakai oleh data ${dependent} dan tidak dapat dihapus.`)
    this.name = 'KategoriInUseError'
    this.type = type
    this.id = id
    this.dependent = dependent
  }
}

function assertKategoriNotInUse(
  type: KategoriType,
  id: number,
  database: Db = appDb(),
): void {
  const dependent = findDependent(type, id, database)
  if (dependent !== null) throw new KategoriInUseError(type, id, dependent)
}

function findDependent(type: KategoriType, id: number, database: Db): string | null {
  switch (type) {
    case 'KONTINGEN':
      if (has(database, pesilat, pesilat.kontingen_id, id)) return 'peserta tanding'
      if (has(database, pesilatSeni, pesilatSeni.kontingen_id, id)) return 'peserta seni'
      if (has(database, officials, officials.kontingen_id, id)) return 'official'
      return null
    case 'KELAS':
      if (has(database, pesilat, pesilat.kelas_id, id)) return 'peserta tanding'
      if (has(database, undian, undian.kelas_id, id)) return 'undian'
      if (has(database, pertandingan, pertandingan.kelas_id, id)) return 'pertandingan'
      return null
    case 'SENI':
      if (has(database, pesilatSeni, pesilatSeni.kategori_seni_id, id)) return 'peserta seni'
      if (has(database, undian, undian.kategori_seni_id, id)) return 'undian'
      if (has(database, pertandinganSeni, pertandinganSeni.kategori_id, id)) return 'pertandingan seni'
      return null
    case 'JABATAN':
      if (has(database, officials, officials.jabatan_id, id)) return 'official'
      return null
  }
}

function has(
  database: Db,
  table: typeof pesilat | typeof pesilatSeni | typeof officials | typeof undian | typeof pertandingan | typeof pertandinganSeni,
  column:
    | typeof pesilat.kontingen_id
    | typeof pesilat.kelas_id
    | typeof pesilatSeni.kontingen_id
    | typeof pesilatSeni.kategori_seni_id
    | typeof officials.kontingen_id
    | typeof officials.jabatan_id
    | typeof undian.kelas_id
    | typeof undian.kategori_seni_id
    | typeof pertandingan.kelas_id
    | typeof pertandinganSeni.kategori_id,
  id: number,
): boolean {
  return (
    database
      .select({ id: table.id })
      .from(table)
      .where(eq(column, id))
      .limit(1)
      .get() !== undefined
  )
}

function createKategori(
  input: { nama?: string | null; type?: string | null },
  tournamentId: number,
  database: Db = appDb(),
): KategoriRow {
  const nama = (input.nama ?? null) as string
  switch (input.type) {
    case 'KONTINGEN':
      return createKontingen({ tournament_id: tournamentId, nama }, database)
    case 'KELAS':
      return createKelas({ tournament_id: tournamentId, nama }, database)
    case 'SENI':
      return createKategoriSeni({ tournament_id: tournamentId, nama, jenis: 'TUNGGAL' }, database)
    case 'JABATAN':
      return createJabatan({ tournament_id: tournamentId, nama }, database)
    default:
      throw new Error(`unknown kategori type: ${String(input.type)}`)
  }
}

function updateKategori(
  input: { id?: string | number | null; nama?: string | null; type?: string | null },
  database: Db = appDb(),
): KategoriRow | undefined {
  const id = toId(input.id)
  if (id === null) return undefined
  const nama = (input.nama ?? null) as string

  switch (input.type) {
    case 'KONTINGEN':
      return findKontingen(id, database) ? updateKontingen(id, { nama }, database) : undefined
    case 'KELAS':
      return findKelas(id, database) ? updateKelas(id, { nama }, database) : undefined
    case 'SENI':
      return findKategoriSeni(id, database) ? updateKategoriSeni(id, { nama }, database) : undefined
    case 'JABATAN':
      return findJabatan(id, database) ? updateJabatan(id, { nama }, database) : undefined
    default:
      throw new Error(`unknown kategori type: ${String(input.type)}`)
  }
}

export function deleteKategori(
  input: { id?: string | number | null; type?: string | null },
  database: Db = appDb(),
): boolean {
  const id = toId(input.id)
  if (id === null) return false
  if (input.type === 'KONTINGEN' || input.type === 'KELAS' || input.type === 'SENI' || input.type === 'JABATAN') {
    if (!findRowForType(input.type, id, database)) return false
    assertKategoriNotInUse(input.type, id, database)
  }
  switch (input.type) {
    case 'KONTINGEN':
      return deleteKontingen(id, database)
    case 'KELAS':
      return deleteKelas(id, database)
    case 'SENI':
      return deleteKategoriSeni(id, database)
    case 'JABATAN':
      return deleteJabatan(id, database)
    default:
      throw new Error(`unknown kategori type: ${String(input.type)}`)
  }
}

function createKategoriSeniRecord(
  input: { nama?: string | null; jenis?: string | null },
  tournamentId: number,
  database: Db = appDb(),
): KategoriSeni {
  return createKategoriSeni(
    {
      tournament_id: tournamentId,
      nama: (input.nama ?? null) as string,
      jenis: (input.jenis ?? null) as 'TUNGGAL' | 'GANDA' | 'REGU',
    },
    database,
  )
}

function updateKategoriSeniRecord(
  input: { id?: string | number | null; nama?: string | null; jenis?: string | null },
  database: Db = appDb(),
): KategoriSeni {
  const id = toId(input.id)
  const existing = id === null ? undefined : findKategoriSeni(id, database)
  if (!existing) throw new Error(`kategori_seni not found: ${String(input.id)}`)
  return updateKategoriSeni(
    id!,
    {
      nama: (input.nama ?? null) as string,
      jenis: (input.jenis ?? null) as KategoriSeni['jenis'],
    },
    database,
  )!
}

function findRowForType(type: KategoriType, id: number, database: Db): KategoriRow | undefined {
  switch (type) {
    case 'KONTINGEN':
      return findKontingen(id, database)
    case 'KELAS':
      return findKelas(id, database)
    case 'SENI':
      return findKategoriSeni(id, database)
    case 'JABATAN':
      return findJabatan(id, database)
  }
}

function toId(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

const SAME_NAME = 'Nama kategori sudah dipakai pada turnamen ini.'

export function listCategories(database: Db, tournament: Tournament): KategoriList {
  return kategoriListSchema.parse({
    tournament: {
      id: tournament.id,
      nama: tournament.nama,
      tempat: tournament.tempat,
      waktu: tournament.waktu,
      jadwal_generated: tournament.jadwal_generated,
      jadwal_seni_generated: tournament.jadwal_seni_generated,
    },
    typeList: [
      ...getKategoriList(tournament.id, database),
      { type: 'JABATAN' as const, name: 'Jabatan', list: getKategoriListByType('JABATAN', tournament.id, database) },
    ].map((group) => ({
      type: group.type,
      name: group.name,
      list: (group.list ?? []).map((row) => ({ id: row.id, nama: row.nama })),
    })),
    kategoriSeniList: getKategoriSeniList(tournament.id, database).map((row) => ({
      id: row.id,
      nama: row.nama,
      jenis: row.jenis,
    })),
  })
}

export function getCategory(database: Db, tournamentId: number, type: KategoriType, id: number): KategoriResource | null {
  const row = findOwnedRow(database, type, id, tournamentId)
  return row ? toResource(type, row.id, row.nama, row.jenis ?? null) : null
}

export function createCategory(database: Db, tournamentId: number, body: KategoriWriteBody): KategoriResource {
  try {
    if (body.type === 'SENI') {
      const row = createKategoriSeniRecord({ nama: body.nama, jenis: body.jenis }, tournamentId, database)
      return toResource('SENI', row.id, row.nama, row.jenis)
    }
    const row = createKategori({ nama: body.nama, type: body.type }, tournamentId, database)
    return toResource(body.type, row.id, row.nama, null)
  } catch (error) {
    if (isUniqueError(error)) throw new ApiError('CONFLICT', SAME_NAME)
    throw error
  }
}

export function updateCategory(
  database: Db,
  tournamentId: number,
  type: KategoriType,
  id: number,
  body: KategoriWriteBody,
): KategoriResource | null {
  if (!findOwnedRow(database, type, id, tournamentId)) return null
  try {
    if (type === 'SENI') {
      const row = updateKategoriSeniRecord({ id, nama: body.nama, jenis: body.jenis }, database)
      return toResource('SENI', row.id, row.nama, row.jenis)
    }
    const row = updateKategori({ id, nama: body.nama, type }, database)
    return row ? toResource(type, row.id, row.nama, null) : null
  } catch (error) {
    if (isUniqueError(error)) throw new ApiError('CONFLICT', SAME_NAME)
    throw error
  }
}

export function deleteCategory(database: Db, tournamentId: number, type: KategoriType, id: number): boolean {
  if (!findOwnedRow(database, type, id, tournamentId)) return false
  try {
    return deleteKategori({ id, type }, database)
  } catch (error) {
    if (error instanceof KategoriInUseError) throw new ApiError('CONFLICT', error.message)
    if (isConstraintError(error)) throw new ApiError('CONFLICT', 'Kategori masih dipakai dan tidak dapat dihapus.')
    throw error
  }
}

interface OwnedRow {
  id: number
  nama: string
  tournament_id: number | null
  jenis?: string | null
}

function findOwnedRow(database: Db, type: KategoriType, id: number, tournamentId: number): OwnedRow | undefined {
  const row: OwnedRow | undefined =
    type === 'KONTINGEN' ? findKontingen(id, database)
    : type === 'KELAS' ? findKelas(id, database)
    : type === 'SENI' ? findKategoriSeni(id, database)
    : findJabatan(id, database)
  return row && row.tournament_id === tournamentId ? row : undefined
}

function toResource(type: KategoriType, id: number, nama: string, jenis: string | null): KategoriResource {
  return { id, type, nama, jenis: type === 'SENI' ? (jenis as KategoriResource['jenis']) : null }
}

function isConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('FOREIGN KEY') || message.includes('SQLITE_CONSTRAINT')
}

function isUniqueError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('UNIQUE constraint failed')
}
