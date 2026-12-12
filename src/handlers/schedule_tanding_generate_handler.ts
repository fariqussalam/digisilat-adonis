import type { TournamentContext } from '../routes/context'
import { generateTandingSchedule } from '../service/schedule-tanding'

/** POST /api/turnamen/:tid/schedules/tanding/generate */
export function scheduleTandingGenerateHandler({ db, tournament }: TournamentContext) {
  return { data: generateTandingSchedule(db, tournament) }
}
