import type { TournamentWrite } from '../../shared/tournament'
import { createTournamentRecord } from '../service/tournament'

/** POST /api/turnamen */
export function tournamentCreateHandler({ body, set }: { body: TournamentWrite; set: { status?: number | string } }) {
  set.status = 201
  return { data: { tournament: createTournamentRecord(body) } }
}
