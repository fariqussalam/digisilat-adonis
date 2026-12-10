import { useQuery } from '@tanstack/react-query'
import { csrfResponseSchema } from '@shared/csrf'
import { tournamentListResponseSchema } from '@shared/tournament'
import { CSRF_ENDPOINT, TOURNAMENTS_ENDPOINT, fetchScreen } from './api'

/**
 * Query keys shared by the layout and the screens, so the active-tournament
 * lookup in `AdminLayout` and the list table reuse one cached request.
 */
export const tournamentsQueryKey = ['tournaments'] as const
export const csrfQueryKey = ['csrf'] as const

/** Tournament list (also the source of the active tournament for the layout). */
export function useTournamentsQuery() {
  return useQuery({
    queryKey: tournamentsQueryKey,
    queryFn: ({ signal }) =>
      fetchScreen(TOURNAMENTS_ENDPOINT, tournamentListResponseSchema, { signal }),
  })
}

/**
 * CSRF token used by the activate/delete forms. Fetched once per page load
 * (`staleTime: Infinity`): the token is valid for the life of the cookie, and
 * the forms are plain POSTs that reload the page afterwards. The server sets
 * the signed `csrf-secret` cookie in the same response.
 */
export function useCsrfQuery() {
  return useQuery({
    queryKey: csrfQueryKey,
    queryFn: ({ signal }) => fetchScreen(CSRF_ENDPOINT, csrfResponseSchema, { signal }),
    staleTime: Infinity,
    gcTime: Infinity,
  })
}
