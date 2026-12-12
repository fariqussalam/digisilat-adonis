import { ApiError } from '../modules/errors'
import { listPertandinganSeni } from '../db/repos'
import { broadcastMatchState } from '../realtime/v2/broadcast'
import type { TournamentContext } from '../routes/context'
import { requirePenampilanInTournament } from '../service/seni'
import { mulaiPertandinganSeni } from '../service/schedule-seni'

/** POST /api/turnamen/:tid/live/seni/start-stop — start a performance, or stop it when `status` is omitted. */
export function liveSeniStartStopHandler({ db, tournament, body }: TournamentContext & {
  body: { id: number; nomor_gelanggang?: string | number; nomor_pool?: string | number; status?: 'BELUM_DIMULAI' }
}) {
  const match = requirePenampilanInTournament(db, tournament.id, body.id)
  if (match.status === 'SELESAI') throw new ApiError('CONFLICT', 'Penampilan sudah selesai.')
  if (body.nomor_pool != null && String(body.nomor_pool) !== '' && Number(body.nomor_pool) !== match.nomor_pool)
    throw new ApiError('CONFLICT', 'Pool telah berubah. Muat ulang jadwal.')
  const previous = listPertandinganSeni({ tournamentId: tournament.id }, db)
    .filter((row) => row.id !== match.id && row.nomor_pool === match.nomor_pool && row.status === 'BERJALAN')
  if (!mulaiPertandinganSeni({ id: match.id, nomor_pool: match.nomor_pool, status: body.status }, tournament.id, db))
    throw new ApiError('NOT_FOUND', 'Penampilan tidak ditemukan.')
  broadcastMatchState(match.id, 'seni')
  if (!body.status) for (const row of previous) broadcastMatchState(row.id, 'seni')
  return { data: { success: true as const } }
}
