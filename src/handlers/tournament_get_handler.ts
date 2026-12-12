import type { TournamentContext } from '../routes/context'
import { tournamentDetail } from '../service/tournament'

/** GET /api/turnamen/:tid */
export function tournamentGetHandler({ tournament }: TournamentContext) {
  return { data: { tournament: tournamentDetail(tournament) } }
}
