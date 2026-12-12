import type { TournamentContext } from '../routes/context'
import { seedTournamentRecord } from '../service/tournament'

/** POST /api/turnamen/:tid/seed */
export function tournamentSeedHandler({ db, tournament }: TournamentContext) {
  seedTournamentRecord(tournament.id, db)
  return { data: { success: true as const } }
}
