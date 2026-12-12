import type { TournamentContext } from '../routes/context'
import { listCategories } from '../service/category'

/** GET /api/turnamen/:tid/categories */
export function categoryListHandler({ db, tournament }: TournamentContext) {
  return { data: listCategories(db, tournament) }
}
