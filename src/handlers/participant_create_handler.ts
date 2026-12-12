import type { PesertaType, PesertaWriteBody } from '../../shared/peserta'
import type { TournamentContext } from '../routes/context'
import { createParticipant } from '../service/participant'

/** POST /api/turnamen/:tid/participants/:type */
export function participantCreateHandler({ db, tournament, params, body, set }: TournamentContext & {
  params: { type: PesertaType }
  body: PesertaWriteBody
  set: { status?: number | string }
}) {
  set.status = 201
  return { data: { peserta: createParticipant(db, tournament, params.type, body) } }
}
