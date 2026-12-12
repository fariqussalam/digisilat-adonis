import { findActiveTournament } from '../db/repos'
import type { Db } from '../db/client'
import { ApiError } from '../api/errors'

/** Reject a form submitted after another tab switched the active tournament. */
export function guardTournamentScope(request: Request, database: Db): void {
  const expected = request.headers.get('x-tournament-id')
  const active = findActiveTournament(database)
  if (!active) throw new ApiError('CONFLICT', 'Belum ada turnamen aktif.')
  if (!expected || !/^\d+$/.test(expected) || Number(expected) !== active.id) {
    throw new ApiError('CONFLICT', 'Turnamen aktif telah berubah. Muat ulang halaman sebelum menyimpan.')
  }
}
