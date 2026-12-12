import type { TournamentContext } from '../routes/context'
import { deleteTournamentData } from '../service/tournament'

/** POST /api/turnamen/:tid/clear-data: keeps the tournament row. */
export function tournamentClearDataHandler({ db, tournament }: TournamentContext) {
  deleteTournamentData(tournament.id, db)
  return { data: { success: true as const } }
}
