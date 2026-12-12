import type { TournamentContext } from '../routes/context'
import { lockDraw } from '../service/draw'

/** POST /api/turnamen/:tid/draws/:id/lock */
export function drawLockHandler({ db, tournament, params }: TournamentContext & { params: { id: number } }) {
  return { data: { success: true as const, undian: lockDraw(db, tournament, params.id) } }
}
