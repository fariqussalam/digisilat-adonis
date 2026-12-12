import type { TournamentContext } from '../routes/context'
import { resetSeniPerformerNumbers } from '../service/schedule-seni'

/** POST /api/turnamen/:tid/schedules/seni/reset-penampil */
export function scheduleSeniPenampilResetHandler({ db, tournament }: TournamentContext) {
  resetSeniPerformerNumbers(db, tournament)
  return { data: { success: true as const } }
}
