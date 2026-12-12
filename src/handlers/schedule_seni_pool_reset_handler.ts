import type { TournamentContext } from '../routes/context'
import { resetSeniPools } from '../service/schedule-seni'

/** POST /api/turnamen/:tid/schedules/seni/reset-pool */
export function scheduleSeniPoolResetHandler({ db, tournament }: TournamentContext) {
  resetSeniPools(db, tournament)
  return { data: { success: true as const } }
}
