import type { SeniMatchBody } from '../../shared/jadwal'
import type { TournamentContext } from '../routes/context'
import { updateSeniMatch } from '../service/schedule-seni'

/** PATCH /api/turnamen/:tid/schedules/seni/matches/:id */
export function scheduleSeniMatchUpdateHandler({ db, tournament, params, body }: TournamentContext & { params: { id: number }; body: SeniMatchBody }) {
  updateSeniMatch(db, tournament, params.id, body)
  return { data: { success: true as const } }
}
