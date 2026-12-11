/** Tournament admin screens. */
import type { ApiRoute } from '../index'
import { TOURNAMENTS_SCREEN_PATH, loadTournamentsScreen } from '../screens/tournaments'

export const tournamentRoutes: readonly ApiRoute[] = [
  {
    path: TOURNAMENTS_SCREEN_PATH,
    methods: {
      GET: (deps) => loadTournamentsScreen(deps.database),
    },
  },
]
