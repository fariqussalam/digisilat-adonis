import type { TournamentContext } from '../routes/context'
import { loadTandingGelanggangScreen } from '../service/tanding'

/** GET /api/turnamen/:tid/live/tanding/arenas/:nomor — operator page of one gelanggang. */
export function liveTandingArenaGetHandler({ db, tournament, params }: TournamentContext & { params: { nomor: string } }) {
  return { data: loadTandingGelanggangScreen(db, tournament, params.nomor) }
}
