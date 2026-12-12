import type { TournamentContext } from '../routes/context'
import { loadJadwalSeniScreen } from '../service/schedule-seni'

/** GET /api/turnamen/:tid/schedules/seni?kategori= */
export function scheduleSeniGetHandler({ db, tournament, query }: TournamentContext & { query: { kategori?: string } }) {
  return { data: loadJadwalSeniScreen(db, tournament, query.kategori ?? null) }
}
