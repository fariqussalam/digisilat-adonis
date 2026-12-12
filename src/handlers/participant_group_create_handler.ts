import type { PesertaGroupWriteBody } from '../../shared/peserta'
import type { TournamentContext } from '../routes/context'
import { createParticipantGroup } from '../service/participant'

/** POST /api/turnamen/:tid/participants/groups/:type */
export function participantGroupCreateHandler({ db, tournament, params, body, set }: TournamentContext & {
  params: { type: 'tanding' | 'seni' }
  body: PesertaGroupWriteBody
  set: { status?: number | string }
}) {
  set.status = 201
  return { data: createParticipantGroup(db, tournament, params.type, body) }
}
