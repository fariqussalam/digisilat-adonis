import type { TournamentContext } from '../routes/context'
import { participantGroupOptions } from '../service/participant'

/** GET /api/turnamen/:tid/participants/groups/:type/options */
export function participantGroupOptionsHandler({ db, tournament, params }: TournamentContext & { params: { type: 'tanding' | 'seni' } }) {
  return { data: participantGroupOptions(db, tournament, params.type) }
}
