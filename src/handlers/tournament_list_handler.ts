import { listTournaments } from '../service/tournament'

/** GET /api/turnamen */
export function tournamentListHandler() {
  return { data: listTournaments() }
}
