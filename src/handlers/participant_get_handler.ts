import type { PesertaType } from '../../shared/peserta'
import type { TournamentContext } from '../routes/context'
import { participantForm } from '../service/participant'

/** GET /api/turnamen/:tid/participants/:type/:id */
export function participantGetHandler({ db, tournament, params }: TournamentContext & { params: { type: PesertaType; id: number } }) {
  return { data: participantForm(db, tournament, params.type, params.id) }
}
