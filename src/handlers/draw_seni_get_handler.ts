import type { TournamentContext } from '../routes/context'
import { undianSeniScreen } from '../service/draw'

/** GET /api/turnamen/:tid/draws/seni?kategori= */
export function drawSeniGetHandler({ db, tournament, query }: TournamentContext & { query: { kategori?: string } }) {
  return { data: undianSeniScreen(db, tournament, query.kategori ?? null) }
}
