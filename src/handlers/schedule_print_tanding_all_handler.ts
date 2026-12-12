import type { TournamentContext } from '../routes/context'
import { buildCetakSemuaJadwal } from '../service/schedule-tanding'
import { attachment, DOCX_CONTENT_TYPE } from './attachment'

/** GET /api/turnamen/:tid/schedules/print/tanding-all?kelas= */
export async function schedulePrintTandingAllHandler({ db, tournament, query }: TournamentContext & { query: { kelas?: string } }) {
  const result = await buildCetakSemuaJadwal({ kelas: query.kelas }, tournament.id, { database: db })
  return attachment(new Uint8Array(result.buffer), result.filename, DOCX_CONTENT_TYPE)
}
