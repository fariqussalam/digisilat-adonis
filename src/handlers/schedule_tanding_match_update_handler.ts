import type { TandingMatchBody } from '../../shared/jadwal'
import type { TournamentContext } from '../routes/context'
import { updateTandingMatch } from '../service/schedule-tanding'

/** PATCH /api/turnamen/:tid/schedules/tanding/matches/:id */
export function scheduleTandingMatchUpdateHandler({ db, tournament, params, body }: TournamentContext & { params: { id: number }; body: TandingMatchBody }) {
  updateTandingMatch(db, tournament, params.id, body)
  return { data: { success: true as const } }
}
