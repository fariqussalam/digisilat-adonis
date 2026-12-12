/**
 * Schedule API service — typed writes over `src/domain/jadwal-tanding.ts`,
 * `src/domain/jadwal-seni.ts` and `src/domain/bracket.ts`.
 *
 * Reads stay on the existing screen loaders. This layer owns:
 *   - active-tournament resolution (`409`),
 *   - row ownership (`404` for a match from another tournament),
 *   - PATCH merging (an omitted field keeps the stored value),
 *   - the legacy idempotency outcomes: generation on an already-generated
 *     tournament reports `already-generated` instead of duplicating rows.
 *
 * Match edits are single-row writes; each domain function already runs its
 * own transaction where more than one row changes (reset/generation).
 */
import type { Db } from '../../db/client'
import type { Tournament } from '../../db/schema'
import {
  findActiveTournament,
  findPertandingan,
  findPertandinganSeni,
  listPertandingan,
  listPertandinganSeni,
} from '../../db/repos'
import {
  generateJadwalSeni,
  resetNomorPenampil,
  resetPool,
  updatePartaiSeni,
  updatePool,
} from '../../domain/jadwal-seni'
import {
  resetGelanggang,
  updateGelanggang,
  updatePartai,
} from '../../domain/jadwal-tanding'
import {
  collectBracketUndians,
  generateJadwalForTournament,
} from '../../domain/bracket'
import type {
  SeniMatchBody,
  SeniSettingsBody,
  TandingMatchBody,
  TandingSettingsBody,
} from '../../../shared/jadwal'
import { ApiError } from '../../api/errors'

export function requireActiveTournament(database: Db): Tournament {
  const active = findActiveTournament(database)
  if (!active) throw new ApiError('CONFLICT', 'Belum ada turnamen aktif.')
  return active
}

/* ------------------------------------------------------------------------- */
/* tanding                                                                    */
/* ------------------------------------------------------------------------- */

export interface GenerateResult {
  generated: boolean
  reason: 'already-generated' | null
  matches: number
}

export function generateTandingSchedule(database: Db): GenerateResult {
  const active = requireActiveTournament(database)
  if (active.jadwal_generated) {
    return { generated: false, reason: 'already-generated', matches: 0 }
  }

  try {
    const undians = collectBracketUndians(active.id, database)
    const created = generateJadwalForTournament(undians, { id: active.id }, database)
    return { generated: true, reason: null, matches: created.length }
  } catch (error) {
    console.error('[schedules] tanding generation failed:', error)
    throw new ApiError('INTERNAL', 'Gagal membuat jadwal tanding.')
  }
}

export function updateTandingSettings(database: Db, body: TandingSettingsBody): void {
  const active = requireActiveTournament(database)
  if (!updateGelanggang(active.id, body.jumlah_gelanggang, database)) {
    throw validationError('jumlah_gelanggang', 'Jumlah gelanggang tidak valid.')
  }
}

export function updateTandingMatch(database: Db, id: number, body: TandingMatchBody): void {
  const active = requireActiveTournament(database)
  const match = findPertandingan(id, database)
  if (!match || match.tournament_id !== active.id) {
    throw new ApiError('NOT_FOUND', 'Pertandingan tidak ditemukan.')
  }
  if (body.version !== undefined && body.version !== match.version) {
    throw new ApiError('CONFLICT', 'Jadwal telah berubah. Muat ulang data sebelum menyimpan.')
  }

  // PATCH: omitted fields keep their stored value.
  const gelanggang =
    body.nomor_gelanggang === undefined ? match.nomor_gelanggang : body.nomor_gelanggang
  const partai = body.nomor_partai === undefined ? match.nomor_partai : body.nomor_partai

  const updated = updatePartai(
    { id, nomor_gelanggang: gelanggang, nomor_partai: partai },
    database,
  )
  if (!updated) throw new ApiError('NOT_FOUND', 'Pertandingan tidak ditemukan.')
}

export function resetTandingSchedule(database: Db): void {
  const active = requireActiveTournament(database)
  const matches = listPertandingan({ tournamentId: active.id }, database)
  if (matches.some((match) => match.status === 'BERJALAN' || (match.pemenang && match.alasan_kemenangan !== 'MENANG_BYE'))) {
    throw new ApiError('CONFLICT', 'Jadwal memiliki pertandingan berjalan atau hasil. Reset tidak tersedia.')
  }
  resetGelanggang(active.id, database)
}

/* ------------------------------------------------------------------------- */
/* seni                                                                       */
/* ------------------------------------------------------------------------- */

export function generateSeniSchedule(database: Db): GenerateResult {
  const active = requireActiveTournament(database)
  const result = generateJadwalSeni(active.id, database)
  if (result.status === 'already-generated') {
    return { generated: false, reason: 'already-generated', matches: 0 }
  }
  if (result.status === 'error') {
    console.error('[schedules] seni generation failed:', result.error)
    throw new ApiError('INTERNAL', 'Gagal membuat jadwal seni.')
  }
  return { generated: true, reason: null, matches: result.inserted }
}

export function updateSeniSettings(database: Db, body: SeniSettingsBody): void {
  const active = requireActiveTournament(database)
  if (!updatePool(active.id, body.jumlah_pool, database)) {
    throw validationError('jumlah_pool', 'Jumlah pool minimal 1.')
  }
}

export function updateSeniMatch(database: Db, id: number, body: SeniMatchBody): void {
  const active = requireActiveTournament(database)
  const match = findPertandinganSeni(id, database)
  if (!match || match.tournament_id !== active.id) {
    throw new ApiError('NOT_FOUND', 'Pertandingan seni tidak ditemukan.')
  }
  if (body.version !== undefined && body.version !== match.version) {
    throw new ApiError('CONFLICT', 'Jadwal telah berubah. Muat ulang data sebelum menyimpan.')
  }

  const patch: { id: number; nomor_pool?: number | null; nomor_penampil?: string | null } = {
    id,
  }
  if (body.nomor_pool !== undefined) patch.nomor_pool = body.nomor_pool
  if (body.nomor_penampil !== undefined) patch.nomor_penampil = body.nomor_penampil

  if (!updatePartaiSeni(patch, database)) {
    throw new ApiError('NOT_FOUND', 'Pertandingan seni tidak ditemukan.')
  }
}

export function resetSeniPools(database: Db): void {
  const active = requireActiveTournament(database)
  requireUnstartedSeni(active.id, database)
  resetPool(active.id, database)
}

export function resetSeniPerformerNumbers(database: Db): void {
  const active = requireActiveTournament(database)
  requireUnstartedSeni(active.id, database)
  resetNomorPenampil(active.id, database)
}

function validationError(field: string, message: string): ApiError {
  return new ApiError('VALIDATION', 'Data permintaan tidak valid.', 422, { [field]: [message] })
}

function requireUnstartedSeni(tournamentId: number, database: Db): void {
  const matches = listPertandinganSeni({ tournamentId }, database)
  if (matches.some((match) => match.status !== 'BELUM_DIMULAI' || match.skor_akhir !== null)) {
    throw new ApiError('CONFLICT', 'Jadwal memiliki penampilan berjalan atau hasil. Reset tidak tersedia.')
  }
}
