import type { TournamentContext } from '../routes/context'
import { rekapMedaliScreen } from '../service/recap'

/** GET /api/turnamen/:tid/recaps/medali */
export function recapMedaliHandler({ db, tournament }: TournamentContext) {
  return { data: rekapMedaliScreen(db, tournament) }
}
