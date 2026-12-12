import { useQuery } from '@tanstack/react-query'
import { csrfResponseSchema } from '@shared/csrf'
import { CSRF_ENDPOINT, fetchScreen } from './api'

/**
 * Shared query hooks. The tournament list moved to
 * `features/tournaments/queries.ts` when the list switched to `/api/tournaments`;
 * it is re-exported here so the layout keeps one import.
 */
export { tournamentKeys, useTournamentQuery, useTournamentsQuery } from './features/tournaments/queries'

export const csrfQueryKey = ['csrf'] as const

/**
 * CSRF token for any screen that still renders a legacy form. Kept for the
 * not-yet-migrated areas; the tournaments screens now let the mutation client
 * fetch the token lazily.
 */
export function useCsrfQuery() {
  return useQuery({
    queryKey: csrfQueryKey,
    queryFn: ({ signal }) => fetchScreen(CSRF_ENDPOINT, csrfResponseSchema, { signal }),
    staleTime: Infinity,
    gcTime: Infinity,
  })
}
