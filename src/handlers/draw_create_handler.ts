import type { DrawBody } from '../../shared/undian'
import type { TournamentContext } from '../routes/context'
import { runDraw } from '../service/draw'

/** POST /api/turnamen/:tid/draws */
export function drawCreateHandler({ db, tournament, body }: TournamentContext & { body: DrawBody }) {
  return { data: { success: true as const, undian: runDraw(db, tournament, body) } }
}
