import type { KategoriType, KategoriWriteBody } from '../../shared/kategori'
import { ApiError } from '../modules/errors'
import type { TournamentContext } from '../routes/context'
import { updateCategory } from '../service/category'

/** PATCH /api/turnamen/:tid/categories/:type/:id */
export function categoryUpdateHandler({ db, tournament, params, body }: TournamentContext & { params: { type: KategoriType; id: number }; body: KategoriWriteBody }) {
  if (body.type !== params.type) {
    throw new ApiError('VALIDATION', 'Data permintaan tidak valid.', 422, { type: [`Tipe kategori harus ${params.type}.`] })
  }
  const kategori = updateCategory(db, tournament.id, params.type, params.id, body)
  if (!kategori) throw new ApiError('NOT_FOUND', 'Kategori tidak ditemukan.')
  return { data: { kategori } }
}
