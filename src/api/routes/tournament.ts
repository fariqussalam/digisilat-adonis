/** Tournament admin screens (`docs/ADMIN_PORT_SPEC.md` §3). */
import { TOURNAMENT_EDIT_SCREEN_PATH } from '../../../shared/tournament'
import type { ApiRoute } from '../index'
import { loadTournamentEditScreen } from '../screens/tournament'
import { TOURNAMENTS_SCREEN_PATH, loadTournamentsScreen } from '../screens/tournaments'

export const tournamentRoutes: readonly ApiRoute[] = [
  {
    path: TOURNAMENTS_SCREEN_PATH,
    methods: {
      GET: (deps) => loadTournamentsScreen(deps.database),
    },
  },
  {
    // `:id` comes from the Edge `/tournament/edit/:id` path segment.
    path: TOURNAMENT_EDIT_SCREEN_PATH,
    methods: {
      GET: (deps) => loadTournamentEditScreen(deps.params?.id ?? null, deps.database),
    },
  },
]
