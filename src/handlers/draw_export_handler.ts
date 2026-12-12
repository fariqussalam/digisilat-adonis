import { attachment } from './attachment'
import type { TournamentContext } from '../routes/context'
import { exportDrawFile } from '../service/draw'

export async function drawExportHandler({ db, tournament, params }: TournamentContext & { params: { id: number } }) {
  const { bytes, filename } = await exportDrawFile(db, tournament, params.id)
  return attachment(bytes, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
}
