import { renderDocx } from '../exports/docx'
import { jadwalSeniPoolFilename } from '../exports/filenames'
import { ApiError } from '../modules/errors'
import type { TournamentContext } from '../routes/context'
import { buildSeniPrintList } from '../service/schedule-seni'
import { attachment, DOCX_CONTENT_TYPE } from './attachment'

/** GET /api/turnamen/:tid/schedules/print/pool/:nomorPool?kategori= */
export async function schedulePrintPoolHandler({ db, tournament, params, query }: TournamentContext & { params: { nomorPool: string }; query: { kategori?: string } }) {
  if (!/^\d+$/.test(params.nomorPool) || Number(params.nomorPool) < 1) throw new ApiError('BAD_REQUEST', 'Nomor pool tidak valid.')
  const rows = buildSeniPrintList(tournament.id, { kategori: query.kategori, nomorPool: params.nomorPool, includePool: true }, db)
  const bytes = await renderDocx('template-pool-list.docx', { pool: [{ idx: 1, nomor_pool: params.nomorPool, pertandinganList: rows }] })
  return attachment(new Uint8Array(bytes), jadwalSeniPoolFilename(params.nomorPool), DOCX_CONTENT_TYPE)
}
