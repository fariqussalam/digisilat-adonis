import type { TournamentContext } from '../routes/context'
import { bracketGalleryScreen } from '../service/bracket'

/** GET /api/turnamen/:tid/draws/brackets */
export function bracketGalleryGetHandler({ db, tournament }: TournamentContext) {
  return { data: bracketGalleryScreen(db, tournament) }
}
