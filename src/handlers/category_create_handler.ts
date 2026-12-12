import type { KategoriWriteBody } from '../../shared/kategori'
import type { TournamentContext } from '../routes/context'
import { createCategory } from '../service/category'

/** POST /api/turnamen/:tid/categories */
export function categoryCreateHandler({ db, tournament, body, set }: TournamentContext & { body: KategoriWriteBody; set: { status?: number | string } }) {
  set.status = 201
  return { data: { kategori: createCategory(db, tournament.id, body) } }
}
