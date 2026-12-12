import type { TournamentContext } from '../routes/context'
import { loadJadwalTandingScreen } from '../service/schedule-tanding'

/** GET /api/turnamen/:tid/schedules/tanding?kelas= */
export function scheduleTandingGetHandler({ db, tournament, query }: TournamentContext & { query: { kelas?: string } }) {
  return { data: loadJadwalTandingScreen(db, tournament, query.kelas ?? null) }
}
