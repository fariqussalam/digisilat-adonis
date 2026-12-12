import type { TournamentContext } from '../routes/context'
import { getNilai } from '../service/schedule-tanding'
import { requireTandingInTournament } from '../service/tanding'

/** GET /api/turnamen/:tid/live/tanding/nilai/:id — judges whose red and blue totals are equal. */
export function liveTandingNilaiGetHandler({ db, tournament, params }: TournamentContext & { params: { id: number } }) {
  requireTandingInTournament(db, tournament.id, params.id)
  return { data: getNilai(params.id, db) }
}
