/**
 * Category API service — typed surface over `src/domain/kategori.ts`.
 *
 * A category row lives in one of four master tables and belongs to the active
 * tournament. The service adds the two checks the legacy controller relied on
 * the UI for:
 *
 *   - an active tournament must exist for writes (`409 CONFLICT`),
 *   - the row must belong to that tournament (otherwise `404`, so ids from
 *     another tournament cannot be edited or deleted).
 *
 * The domain functions still own the SQL; this file only projects rows and maps
 * "missing" to `null`.
 */
import type { Db } from '../../db/client'
import type { Tournament } from '../../db/schema'
import {
  findActiveTournament,
  findJabatan,
  findKategoriSeni,
  findKelas,
  findKontingen,
} from '../../db/repos'
import {
  KategoriInUseError,
  createKategori,
  createKategoriSeniRecord,
  deleteKategori,
  getKategoriList,
  getKategoriListByType,
  getKategoriSeniList,
  updateKategori,
  updateKategoriSeniRecord,
} from '../../domain/kategori'
import {
  kategoriListSchema,
  type KategoriList,
  type KategoriResource,
  type KategoriType,
  type KategoriWriteBody,
} from '../../../shared/kategori'
import { ApiError } from '../../api/errors'

/** The active tournament, or `409` when the operator has not chosen one yet. */
export function requireActiveTournament(database: Db): Tournament {
  const active = findActiveTournament(database)
  if (!active) {
    throw new ApiError('CONFLICT', 'Belum ada turnamen aktif.')
  }
  return active
}

/** `GET /api/categories` — same payload the kategori screen already consumes. */
export function listCategoryScreen(database: Db): KategoriList {
  const active = findActiveTournament(database)
  if (!active) {
    return kategoriListSchema.parse({ tournament: null, typeList: [], kategoriSeniList: [] })
  }

  return kategoriListSchema.parse({
    tournament: {
      id: active.id,
      nama: active.nama,
      tempat: active.tempat,
      waktu: active.waktu,
      is_active: active.is_active,
      jadwal_generated: active.jadwal_generated,
      jadwal_seni_generated: active.jadwal_seni_generated,
    },
    typeList: [...getKategoriList(active.id, database), { type: 'JABATAN' as const, name: 'Jabatan', list: getKategoriListByType('JABATAN', active.id, database) }].map((group) => ({
      type: group.type,
      name: group.name,
      list: (group.list ?? []).map((row) => ({ id: row.id, nama: row.nama })),
    })),
    kategoriSeniList: getKategoriSeniList(active.id, database).map((row) => ({
      id: row.id,
      nama: row.nama,
      jenis: row.jenis,
    })),
  })
}

/** `GET /api/categories/:type/:id` — `null` when missing or not owned. */
export function getCategoryResource(
  database: Db,
  type: KategoriType,
  id: number,
): KategoriResource | null {
  const active = findActiveTournament(database)
  if (!active) return null
  const row = findOwnedRow(database, type, id, active.id)
  return row ? toResource(type, row.id, row.nama, 'jenis' in row ? (row.jenis ?? null) : null) : null
}

/** `POST /api/categories` — the row lands in the active tournament. */
export function createCategoryRecord(
  database: Db,
  body: KategoriWriteBody,
): KategoriResource {
  const active = requireActiveTournament(database)

  try {
    if (body.type === 'SENI') {
      const row = createKategoriSeniRecord(
        { nama: body.nama, jenis: body.jenis },
        active.id,
        database,
      )
      return toResource('SENI', row.id, row.nama, row.jenis)
    }

    const row = createKategori({ nama: body.nama, type: body.type }, active.id, database)
    return toResource(body.type, row.id, row.nama, null)
  } catch (error) {
    if (isUniqueError(error)) {
      throw new ApiError('CONFLICT', 'Nama kategori sudah dipakai pada turnamen ini.')
    }
    throw error
  }
}

/** `PATCH /api/categories/:type/:id` — `null` when missing or not owned. */
export function updateCategoryRecord(
  database: Db,
  type: KategoriType,
  id: number,
  body: KategoriWriteBody,
): KategoriResource | null {
  const active = requireActiveTournament(database)
  if (!findOwnedRow(database, type, id, active.id)) return null

  try {
    if (type === 'SENI') {
      const row = updateKategoriSeniRecord(
        { id, nama: body.nama, jenis: body.jenis },
        database,
      )
      return toResource('SENI', row.id, row.nama, row.jenis)
    }

    const row = updateKategori({ id, nama: body.nama, type }, database)
    return row ? toResource(type, row.id, row.nama, null) : null
  } catch (error) {
    if (isUniqueError(error)) {
      throw new ApiError('CONFLICT', 'Nama kategori sudah dipakai pada turnamen ini.')
    }
    throw error
  }
}

/**
 * `DELETE /api/categories/:type/:id` — `false` when missing or not owned.
 *
 * Participants reference masters by plain integer (no FK, same as legacy), so
 * deleting a category does not cascade. A real constraint failure (a future
 * schema change) becomes `409` instead of a 500.
 */
export function deleteCategoryRecord(
  database: Db,
  type: KategoriType,
  id: number,
): boolean {
  const active = requireActiveTournament(database)
  if (!findOwnedRow(database, type, id, active.id)) return false

  try {
    return deleteKategori({ id, type }, database)
  } catch (error) {
    if (error instanceof KategoriInUseError) {
      throw new ApiError('CONFLICT', error.message)
    }
    if (isConstraintError(error)) {
      throw new ApiError('CONFLICT', 'Kategori masih dipakai dan tidak dapat dihapus.')
    }
    throw error
  }
}

/* ------------------------------------------------------------------------- */
/* helpers                                                                    */
/* ------------------------------------------------------------------------- */

interface OwnedRow {
  id: number
  nama: string
  tournament_id: number | null
  jenis?: string
}

function findOwnedRow(
  database: Db,
  type: KategoriType,
  id: number,
  tournamentId: number,
): OwnedRow | undefined {
  const row = findRow(database, type, id)
  if (!row || row.tournament_id !== tournamentId) return undefined
  return row
}

function findRow(database: Db, type: KategoriType, id: number): OwnedRow | undefined {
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

function toResource(
  type: KategoriType,
  id: number,
  nama: string,
  jenis: string | null,
): KategoriResource {
  return {
    id,
    type,
    nama,
    jenis: type === 'SENI' ? (jenis as KategoriResource['jenis']) : null,
  }
}

function isConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('FOREIGN KEY') || message.includes('SQLITE_CONSTRAINT')
}

function isUniqueError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('UNIQUE constraint failed')
}
