import type { SeniSettingsBody } from '../../shared/jadwal'
import type { TournamentContext } from '../routes/context'
import { updateSeniSettings } from '../service/schedule-seni'

/** PATCH /api/turnamen/:tid/schedules/seni/settings */
export function scheduleSeniSettingsUpdateHandler({ db, tournament, body }: TournamentContext & { body: SeniSettingsBody }) {
  updateSeniSettings(db, tournament, body)
  return { data: { success: true as const } }
}
