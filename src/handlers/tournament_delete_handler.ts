import type { TournamentContext } from '../routes/context'
import { deleteTournamentRecord } from '../service/tournament'

/** DELETE /api/turnamen/:tid */
export function tournamentDeleteHandler({ db, tournament }: TournamentContext) {
  deleteTournamentRecord(tournament, db)
  return { data: { success: true as const } }
}
