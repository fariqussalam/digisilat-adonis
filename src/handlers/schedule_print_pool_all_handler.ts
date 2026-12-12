import { renderDocx } from '../exports/docx'
import { jadwalSeniAllPoolFilename } from '../exports/filenames'
import type { TournamentContext } from '../routes/context'
import { buildSeniPrintList, groupSeniPoolRows } from '../service/schedule-seni'
import { attachment, DOCX_CONTENT_TYPE } from './attachment'

/** GET /api/turnamen/:tid/schedules/print/pool-all?kategori= */
export async function schedulePrintPoolAllHandler({ db, tournament, query }: TournamentContext & { query: { kategori?: string } }) {
  const rows = buildSeniPrintList(tournament.id, { kategori: query.kategori, nomorPool: 'not_null', includePool: true }, db)
  const bytes = await renderDocx('template-pool-list.docx', { pool: groupSeniPoolRows(rows) })
  return attachment(new Uint8Array(bytes), jadwalSeniAllPoolFilename(), DOCX_CONTENT_TYPE)
}
