import type { TournamentContext } from '../routes/context'
import { generateSeniSchedule } from '../service/schedule-seni'

/** POST /api/turnamen/:tid/schedules/seni/generate */
export function scheduleSeniGenerateHandler({ db, tournament }: TournamentContext) {
  return { data: generateSeniSchedule(db, tournament) }
}
