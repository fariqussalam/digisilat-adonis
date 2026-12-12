/**
 * Tournament queries. The list is every tournament (`/api/turnamen`); the
 * detail is the tournament in the URL (`/api/turnamen/:tid`).
 */
import { useQuery } from '@tanstack/react-query'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'

export const tournamentKeys = {
  all: ['tournaments'] as const,
  list: () => [...tournamentKeys.all, 'list'] as const,
  detail: (tid: number) => [...tournamentKeys.all, 'detail', tid] as const,
}

/** `GET /api/turnamen` */
export function useTournamentsQuery() {
  return useQuery({
    queryKey: tournamentKeys.list(),
    queryFn: ({ signal }) => unwrap(api.turnamen.get({ fetch: { signal } })),
  })
}

/** `GET /api/turnamen/:tid` for the tournament in the URL. Disabled on the list page. */
export function useTournamentQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: tournamentKeys.detail(tid),
    queryFn: ({ signal }) => unwrap(api.turnamen({ tid }).get({ fetch: { signal } })),
    enabled: Number.isInteger(tid) && tid > 0,
  })
}
