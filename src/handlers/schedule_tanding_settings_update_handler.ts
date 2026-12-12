import type { TandingSettingsBody } from '../../shared/jadwal'
import type { TournamentContext } from '../routes/context'
import { updateTandingSettings } from '../service/schedule-tanding'

/** PATCH /api/turnamen/:tid/schedules/tanding/settings */
export function scheduleTandingSettingsUpdateHandler({ db, tournament, body }: TournamentContext & { body: TandingSettingsBody }) {
  updateTandingSettings(db, tournament, body)
  return { data: { success: true as const } }
}
