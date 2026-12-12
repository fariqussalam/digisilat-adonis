/**
 * Tournament query options.
 *
 * One key factory scopes every read by tournament id, so an edit on row A can
 * never invalidate or reuse row B's cache entry. The list key is the prefix the
 * layout uses to find the active tournament; activation invalidates the whole
 * `['tournaments']` tree so sidebar flags and dependent screens refresh.
 */
import { useQuery } from '@tanstack/react-query'
import {
  TOURNAMENTS_API_PATH,
  tournamentApiPath,
  tournamentDetailResponseSchema,
  tournamentListResponseSchema,
} from '@shared/tournament'
import { fetchScreen } from '../../api'

export const tournamentKeys = {
  all: ['tournaments'] as const,
  list: () => [...tournamentKeys.all, 'list'] as const,
  detail: (id: string | number) => [...tournamentKeys.all, 'detail', String(id)] as const,
}

/** `GET /api/tournaments` — also the active-tournament source for the layout. */
export function useTournamentsQuery() {
  return useQuery({
    queryKey: tournamentKeys.list(),
    queryFn: ({ signal }) =>
      fetchScreen(TOURNAMENTS_API_PATH, tournamentListResponseSchema, { signal }),
  })
}

/** `GET /api/tournaments/:id` — disabled while the route id is still empty. */
export function useTournamentQuery(id: string) {
  return useQuery({
    queryKey: tournamentKeys.detail(id),
    queryFn: ({ signal }) =>
      fetchScreen(tournamentApiPath(id), tournamentDetailResponseSchema, { signal }),
    enabled: id !== '',
  })
}
