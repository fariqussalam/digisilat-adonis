import type { TournamentContext } from '../routes/context'
import { buildCetakJadwalGelanggang } from '../service/schedule-tanding'
import { attachment, DOCX_CONTENT_TYPE } from './attachment'

/** GET /api/turnamen/:tid/schedules/print/gelanggang?kelas=&nomor_gelanggang= */
export async function schedulePrintGelanggangHandler({ db, tournament, query }: TournamentContext & { query: { kelas?: string; nomor_gelanggang?: string } }) {
  const result = await buildCetakJadwalGelanggang({ kelas: query.kelas, nomor_gelanggang: query.nomor_gelanggang }, tournament.id, { database: db })
  return attachment(new Uint8Array(result.buffer), result.filename, DOCX_CONTENT_TYPE)
}
