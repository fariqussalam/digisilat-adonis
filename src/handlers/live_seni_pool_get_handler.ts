import type { TournamentContext } from '../routes/context'
import { buildSeniPoolScreen } from '../service/seni'
import { SENI_HALAMAN_LIST, getSeniPoolData } from '../service/schedule-seni'

/** GET /api/turnamen/:tid/live/seni/pools/:nomor — admin page of one pool. */
export function liveSeniPoolGetHandler({ db, tournament, params }: TournamentContext & { params: { nomor: string } }) {
  const page = getSeniPoolData(params.nomor, tournament.id, db)
  return { data: buildSeniPoolScreen(tournament, params.nomor, page, SENI_HALAMAN_LIST) }
}
