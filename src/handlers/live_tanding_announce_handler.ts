import { ApiError } from '../modules/errors'
import { broadcastMatchState } from '../realtime/v2/broadcast'
import type { TournamentContext } from '../routes/context'
import { pengumumanPemenangBaru, requireTandingInTournament } from '../service/tanding'

/** POST /api/turnamen/:tid/live/tanding/announce — the dewan announces the winner of a match. */
export function liveTandingAnnounceHandler({ db, tournament, body }: TournamentContext & {
  body: {
    pertandingan_id: number
    sudut: 'Merah' | 'Biru' | 'merah' | 'biru'
    alasan_kemenangan: string
    poin_merah?: string | number
    poin_biru?: string | number
    pemenang_juri?: Record<string, string>
  }
}) {
  requireTandingInTournament(db, tournament.id, body.pertandingan_id)
  const values: Record<string, unknown> = {}
  for (const [judge, winner] of Object.entries(body.pemenang_juri ?? {})) values[`pemenang_juri_${judge}`] = winner
  const result = pengumumanPemenangBaru({ ...body, values }, db)
  if (!result.ok) throw new ApiError('VALIDATION', result.error)
  broadcastMatchState(result.pertandingan.id, 'tanding')
  return { data: { success: true as const } }
}
