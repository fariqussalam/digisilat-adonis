import { useQuery } from '@tanstack/react-query'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'

export const tournamentKeys = {
  all: ['tournaments'] as const,
  list: () => [...tournamentKeys.all, 'list'] as const,
  detail: (tid: number) => [...tournamentKeys.all, 'detail', tid] as const,
}

export function useTournamentsQuery() {
  return useQuery({
    queryKey: tournamentKeys.list(),
    queryFn: ({ signal }) => unwrap(api.turnamen.get({ fetch: { signal } })),
  })
}

export function useTournamentQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: tournamentKeys.detail(tid),
    queryFn: ({ signal }) => unwrap(api.turnamen({ tid }).get({ fetch: { signal } })),
    enabled: Number.isInteger(tid) && tid > 0,
  })
}
