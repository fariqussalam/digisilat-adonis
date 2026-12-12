import type { TournamentContext } from '../routes/context'
import { undianTandingScreen } from '../service/draw'

/** GET /api/turnamen/:tid/draws/tanding?kelas= */
export function drawTandingGetHandler({ db, tournament, query }: TournamentContext & { query: { kelas?: string } }) {
  return { data: undianTandingScreen(db, tournament, query.kelas ?? null) }
}
