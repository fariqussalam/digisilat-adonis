import type { PesertaType } from '../../shared/peserta'
import type { TournamentContext } from '../routes/context'
import { participantOptions } from '../service/participant'

/** GET /api/turnamen/:tid/participants/:type/options */
export function participantOptionsHandler({ db, tournament, params }: TournamentContext & { params: { type: PesertaType } }) {
  return { data: participantOptions(db, tournament, params.type) }
}
