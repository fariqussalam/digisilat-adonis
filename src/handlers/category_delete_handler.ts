import type { KategoriType } from '../../shared/kategori'
import { ApiError } from '../modules/errors'
import type { TournamentContext } from '../routes/context'
import { deleteCategory } from '../service/category'

/** DELETE /api/turnamen/:tid/categories/:type/:id */
export function categoryDeleteHandler({ db, tournament, params }: TournamentContext & { params: { type: KategoriType; id: number } }) {
  if (!deleteCategory(db, tournament.id, params.type, params.id)) throw new ApiError('NOT_FOUND', 'Kategori tidak ditemukan.')
  return { data: { success: true as const } }
}
