import type { TournamentContext } from '../routes/context'
import { resetTandingSchedule } from '../service/schedule-tanding'

/** POST /api/turnamen/:tid/schedules/tanding/reset */
export function scheduleTandingResetHandler({ db, tournament }: TournamentContext) {
  resetTandingSchedule(db, tournament)
  return { data: { success: true as const } }
}
