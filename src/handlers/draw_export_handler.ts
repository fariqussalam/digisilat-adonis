import type { TournamentContext } from '../routes/context'
import { exportDrawFile } from '../service/draw'

/** POST /api/turnamen/:tid/draws/:id/export: writes the xlsx, returns its path for /file/download */
export async function drawExportHandler({ db, tournament, params }: TournamentContext & { params: { id: number } }) {
  return { data: await exportDrawFile(db, tournament, params.id) }
}
