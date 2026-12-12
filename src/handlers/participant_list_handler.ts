import type { PesertaType } from '../../shared/peserta'
import type { TournamentContext } from '../routes/context'
import { listParticipants } from '../service/participant'

/** GET /api/turnamen/:tid/participants/:type */
export function participantListHandler({ db, tournament, params }: TournamentContext & { params: { type: PesertaType } }) {
  return { data: listParticipants(db, tournament, params.type) }
}
