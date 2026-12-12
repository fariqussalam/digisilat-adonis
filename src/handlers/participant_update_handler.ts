import type { PesertaType, PesertaWriteBody } from '../../shared/peserta'
import { ApiError } from '../modules/errors'
import type { TournamentContext } from '../routes/context'
import { updateParticipant } from '../service/participant'

/** PATCH /api/turnamen/:tid/participants/:type/:id */
export function participantUpdateHandler({ db, tournament, params, body }: TournamentContext & {
  params: { type: PesertaType; id: number }
  body: PesertaWriteBody
}) {
  const peserta = updateParticipant(db, tournament, params.type, params.id, body)
  if (!peserta) throw new ApiError('NOT_FOUND', 'Peserta tidak ditemukan.')
  return { data: { peserta } }
}
