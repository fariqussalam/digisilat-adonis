/**
 * Draw API service — typed surface over `src/domain/undian.ts`.
 *
 * The domain already enforces the draw rules (locked draws are not redrawn,
 * redraw replaces rows atomically, the export refuses a missing class/bracket).
 * This layer adds the HTTP preconditions:
 *
 *   - an active tournament is required (`409`),
 *   - the class/category must belong to that tournament (`422` on the field),
 *   - an undian row must belong to the active tournament before lock/export
 *     (`404`), so ids cannot cross tournaments.
 */
import type { Db } from '../../db/client'
import type { Tournament } from '../../db/schema'
import {
  findActiveTournament,
  findKategoriSeni,
  findKelas,
  findUndian,
  findUndianSeni,
  findUndianTanding,
} from '../../db/repos'
import {
  UndianError,
  drawUndian,
  exportUndianXlsx,
  lockUndian,
} from '../../domain/undian'
import { ApiError } from '../../api/errors'
import { BracketExportError } from '../../exports/xlsx'
import type {
  DrawBody,
  UndianExportResponse,
  UndianResource,
} from '../../../shared/undian'

export function requireActiveTournament(database: Db): Tournament {
  const active = findActiveTournament(database)
  if (!active) throw new ApiError('CONFLICT', 'Belum ada turnamen aktif.')
  return active
}

/** Randomise one class/category and return the persisted undian row. */
export function draw(database: Db, body: DrawBody): UndianResource {
  const active = requireActiveTournament(database)
  if ((body.type === 'tanding' && active.jadwal_generated) || (body.type === 'seni' && active.jadwal_seni_generated)) {
    throw new ApiError('CONFLICT', 'Jadwal sudah dibuat. Undian tidak dapat diubah.')
  }

  if (body.type === 'tanding') {
    const kelas = findKelas(body.kategori_id, database)
    if (!kelas || kelas.tournament_id !== active.id) {
      throw validationError('kategori_id', 'Kelas tidak ditemukan pada turnamen aktif.')
    }
  } else {
    const kategori = findKategoriSeni(body.kategori_id, database)
    if (!kategori || kategori.tournament_id !== active.id) {
      throw validationError('kategori_id', 'Kategori seni tidak ditemukan pada turnamen aktif.')
    }
  }

  const existing = body.type === 'tanding'
    ? findUndianTanding(active.id, body.kategori_id, database)
    : findUndianSeni(active.id, body.kategori_id, database)
  if (existing?.is_locked) throw new ApiError('CONFLICT', 'Undian Dikunci')

  try {
    drawUndian({ kategori: body.kategori_id, type: body.type }, { id: active.id }, { database })
  } catch (error) {
    throw mapUndianError(error)
  }

  const undian =
    body.type === 'tanding'
      ? findUndianTanding(active.id, body.kategori_id, database)
      : findUndianSeni(active.id, body.kategori_id, database)
  if (!undian) throw new ApiError('INTERNAL', 'Undian tidak tersimpan.')
  return toResource(undian)
}

/** Lock the draw and return it; idempotent like the legacy action. */
export function lock(database: Db, id: number): UndianResource {
  const active = requireActiveTournament(database)
  const undian = requireOwnedUndian(database, id, active.id)
  try {
    return toResource(lockUndian(undian.id, database))
  } catch (error) {
    throw mapUndianError(error)
  }
}

/**
 * Export the bracket workbook. `filename: null` reproduces the legacy empty
 * 200 when the class' bracket sheet is missing.
 */
export async function exportDraw(
  database: Db,
  id: number,
  exportedDir?: string,
): Promise<UndianExportResponse['data']> {
  const active = requireActiveTournament(database)
  const undian = requireOwnedUndian(database, id, active.id)
  try {
    const result = await exportUndianXlsx(undian.id, database, { exportedDir })
    return { filename: result.relativePath }
  } catch (error) {
    if (error instanceof BracketExportError && error.code === 'NO_BRACKET_SHEET') {
      return { filename: null }
    }
    throw mapUndianError(error)
  }
}

function requireOwnedUndian(database: Db, id: number, tournamentId: number) {
  const undian = findUndian(id, database)
  if (!undian || undian.tournament_id !== tournamentId) {
    throw new ApiError('NOT_FOUND', 'Undian tidak ditemukan.')
  }
  return undian
}

function toResource(undian: {
  id: number
  type: 'tanding' | 'seni'
  kelas_id: number | null
  kategori_seni_id: number | null
  is_locked: number
}): UndianResource {
  return {
    id: undian.id,
    type: undian.type,
    kelas_id: undian.kelas_id ?? null,
    kategori_seni_id: undian.kategori_seni_id ?? null,
    is_locked: undian.is_locked,
  }
}

function validationError(field: string, message: string): ApiError {
  return new ApiError('VALIDATION', 'Data permintaan tidak valid.', 422, { [field]: [message] })
}

function mapUndianError(error: unknown): unknown {
  if (error instanceof UndianError) {
    if (error.code === 'NOT_FOUND' || error.code === 'KELAS_NOT_FOUND') {
      return new ApiError('NOT_FOUND', 'Kelas atau kategori undian tidak ditemukan.')
    }
    return new ApiError('VALIDATION', error.message)
  }
  if (error instanceof BracketExportError) {
    return new ApiError('VALIDATION', error.message)
  }
  return error
}
