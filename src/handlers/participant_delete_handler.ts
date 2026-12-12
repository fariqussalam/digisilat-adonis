import type { PesertaType } from '../../shared/peserta'
import { ApiError } from '../modules/errors'
import type { TournamentContext } from '../routes/context'
import { deleteParticipant } from '../service/participant'

/** DELETE /api/turnamen/:tid/participants/:type/:id */
export function participantDeleteHandler({ db, tournament, params }: TournamentContext & { params: { type: PesertaType; id: number } }) {
  if (!deleteParticipant(db, tournament, params.type, params.id)) {
    throw new ApiError('NOT_FOUND', 'Peserta tidak ditemukan.')
  }
  return { data: { success: true as const } }
}
