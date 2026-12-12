import type { KategoriType } from '../../shared/kategori'
import { ApiError } from '../modules/errors'
import type { TournamentContext } from '../routes/context'
import { getCategory } from '../service/category'

/** GET /api/turnamen/:tid/categories/:type/:id */
export function categoryGetHandler({ db, tournament, params }: TournamentContext & { params: { type: KategoriType; id: number } }) {
  const kategori = getCategory(db, tournament.id, params.type, params.id)
  if (!kategori) throw new ApiError('NOT_FOUND', 'Kategori tidak ditemukan.')
  return { data: { kategori } }
}
