import type { TournamentContext } from '../routes/context'
import { loadSeniJadwalScreen } from '../service/schedule-seni'

/** GET /api/turnamen/:tid/schedules/seni/pools/:nomor_pool */
export function scheduleSeniPoolGetHandler({ db, tournament, params }: TournamentContext & { params: { nomor_pool: string } }) {
  return { data: loadSeniJadwalScreen(db, tournament, params.nomor_pool) }
}
