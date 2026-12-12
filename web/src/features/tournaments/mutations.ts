/**
 * Tournament mutations (typed API, no page reload).
 *
 * Writes on the list page take the tournament id as a variable, because the
 * list has no `:tid` in its URL. Writes inside a tournament use `useTid()`.
 * Every mutation invalidates only the query tree it changes.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  tournamentCommandResponseSchema,
  tournamentDetailResponseSchema,
  type CreateTournamentBody,
  type UpdateTournamentBody,
} from '@shared/tournament'
import { apiWrite } from '../../lib/api-client'
import { apiBase, useTid } from '../../lib/tournament'
import { tournamentKeys } from './queries'

export function useCreateTournamentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateTournamentBody) =>
      apiWrite('/api/turnamen', {
        method: 'POST',
        body,
        schema: tournamentDetailResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tournamentKeys.list() }),
  })
}

export function useUpdateTournamentMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: UpdateTournamentBody) =>
      apiWrite(apiBase(tid), {
        method: 'PATCH',
        body,
        schema: tournamentDetailResponseSchema,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: tournamentKeys.detail(tid) })
      queryClient.invalidateQueries({ queryKey: tournamentKeys.list() })
    },
  })
}

export function useDeleteTournamentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) =>
      apiWrite(apiBase(id), {
        method: 'DELETE',
        schema: tournamentCommandResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries(),
  })
}

/** Load the fictional sample data, or clear the tournament's data. Keeps the tournament row. */
export function useTournamentDataMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'seed' | 'clear-data' }) =>
      apiWrite(`${apiBase(id)}/${action}`, {
        method: 'POST',
        schema: tournamentCommandResponseSchema,
      }),
    // Seed and clear change participants and categories too: refresh everything.
    onSuccess: () => queryClient.invalidateQueries(),
  })
}
