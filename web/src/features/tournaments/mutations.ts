/**
 * Tournament mutations (typed API, no page reload).
 *
 * Writes on the list page take the tournament id as a variable, because the
 * list has no `:tid` in its URL. Writes inside a tournament use `useTid()`.
 * Every mutation invalidates only the query tree it changes.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { CreateTournamentBody, UpdateTournamentBody } from '@shared/tournament'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'
import { tournamentKeys } from './queries'

export function useCreateTournamentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    // Blank `tempat`/`waktu` are optional in the form type; the server stores NULL for both, so send null.
    mutationFn: (body: CreateTournamentBody) =>
      unwrap(api.turnamen.post({ ...body, tempat: body.tempat ?? null, waktu: body.waktu ?? null })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tournamentKeys.list() }),
  })
}

export function useUpdateTournamentMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: UpdateTournamentBody) => unwrap(api.turnamen({ tid }).patch(body)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: tournamentKeys.detail(tid) })
      queryClient.invalidateQueries({ queryKey: tournamentKeys.list() })
    },
  })
}

export function useDeleteTournamentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => unwrap(api.turnamen({ tid: id }).delete()),
    onSuccess: () => queryClient.invalidateQueries(),
  })
}

/** Load the fictional sample data, or clear the tournament's data. Keeps the tournament row. */
export function useTournamentDataMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'seed' | 'clear-data' }) =>
      unwrap(action === 'seed' ? api.turnamen({ tid: id }).seed.post() : api.turnamen({ tid: id })['clear-data'].post()),
    // Seed and clear change participants and categories too: refresh everything.
    onSuccess: () => queryClient.invalidateQueries(),
  })
}
