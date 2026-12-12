import type { TournamentContext } from '../routes/context'
import { loadTandingHalamanScreen } from '../service/tanding'

/** Query string as a flat record (first value wins), for the role screens. */
function queryRecord(request: Request): Record<string, string> {
  const record: Record<string, string> = {}
  for (const [key, value] of new URL(request.url).searchParams) if (!(key in record)) record[key] = value
  return record
}

/** GET /api/turnamen/:tid/live/tanding/arenas/:nomor/:halaman — dewan, display, juri or timer screen. */
export function liveTandingHalamanGetHandler({ db, tournament, params, request }: TournamentContext & { params: { nomor: string; halaman: string }; request: Request }) {
  return { data: loadTandingHalamanScreen(db, tournament, params.nomor, params.halaman, queryRecord(request)) }
}
