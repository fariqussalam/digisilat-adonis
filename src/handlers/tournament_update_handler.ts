import type { UpdateTournamentBody } from '../../shared/tournament'
import { ApiError } from '../modules/errors'
import type { TournamentContext } from '../routes/context'
import { updateTournamentRecord } from '../service/tournament'

/** PATCH /api/turnamen/:tid */
export function tournamentUpdateHandler({ db, tournament, body }: TournamentContext & { body: UpdateTournamentBody }) {
  const updated = updateTournamentRecord(tournament.id, body, db)
  if (!updated) throw new ApiError('NOT_FOUND', 'Turnamen tidak ditemukan.')
  return { data: { tournament: updated } }
}
