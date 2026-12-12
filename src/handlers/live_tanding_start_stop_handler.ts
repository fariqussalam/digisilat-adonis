import { ApiError } from '../modules/errors'
import { listPertandingan } from '../db/repos'
import { broadcastMatchState } from '../realtime/v2/broadcast'
import type { TournamentContext } from '../routes/context'
import { mulaiPertandingan, requireTandingInTournament } from '../service/tanding'

/** POST /api/turnamen/:tid/live/tanding/start-stop — start a match, or stop it when `status` is omitted. */
export function liveTandingStartStopHandler({ db, tournament, body }: TournamentContext & {
  body: { id: number; nomor_gelanggang?: string | number; nomor_pool?: string | number; status?: 'BELUM_DIMULAI' }
}) {
  const match = requireTandingInTournament(db, tournament.id, body.id)
  if (match.status === 'SELESAI') throw new ApiError('CONFLICT', 'Pertandingan sudah selesai.')
  if (body.nomor_gelanggang != null && Number(body.nomor_gelanggang) !== match.nomor_gelanggang)
    throw new ApiError('CONFLICT', 'Gelanggang telah berubah. Muat ulang jadwal.')
  const previous = listPertandingan({ tournamentId: match.tournament_id, nomorGelanggang: match.nomor_gelanggang ?? undefined }, db)
    .filter((row) => row.id !== match.id && row.status === 'BERJALAN' && match.nomor_gelanggang !== null)
  if (!mulaiPertandingan(match.id, match.nomor_gelanggang, body.status, db)) throw new ApiError('NOT_FOUND', 'Pertandingan tidak ditemukan.')
  broadcastMatchState(match.id, 'tanding')
  if (!body.status) for (const row of previous) broadcastMatchState(row.id, 'tanding')
  return { data: { success: true as const } }
}
