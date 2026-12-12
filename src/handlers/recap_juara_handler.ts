import type { TournamentContext } from '../routes/context'
import { rekapJuaraScreen } from '../service/recap'

/** GET /api/turnamen/:tid/recaps/juara */
export function recapJuaraHandler({ db, tournament }: TournamentContext) {
  return { data: rekapJuaraScreen(db, tournament) }
}
