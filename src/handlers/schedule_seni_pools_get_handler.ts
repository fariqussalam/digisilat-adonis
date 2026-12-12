import type { TournamentContext } from '../routes/context'
import { loadSeniJadwalScreen } from '../service/schedule-seni'

/** GET /api/turnamen/:tid/schedules/seni/pools */
export function scheduleSeniPoolsGetHandler({ db, tournament }: TournamentContext) {
  return { data: loadSeniJadwalScreen(db, tournament, null) }
}
