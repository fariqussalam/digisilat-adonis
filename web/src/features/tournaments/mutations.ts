/**
 * Tournament mutations (typed API, no page reload).
 *
 * Every mutation returns the validated server payload and invalidates only the
 * affected query tree. Duplicate clicks are prevented by the caller through
 * `isPending`; writes are never retried blindly (React Query's default retry
 * for mutations is 0).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  TOURNAMENTS_API_PATH,
  tournamentApiPath,
  tournamentCommandResponseSchema,
  tournamentDetailResponseSchema,
  type CreateTournamentBody,
  type UpdateTournamentBody,
} from '@shared/tournament'
import { apiWrite } from '../../lib/api-client'
import { tournamentKeys } from './queries'

export function useCreateTournamentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateTournamentBody) =>
      apiWrite(TOURNAMENTS_API_PATH, {
        method: 'POST',
        body,
        schema: tournamentDetailResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tournamentKeys.list() }),
  })
}

export interface UpdateTournamentVariables {
  id: string | number
  /** Present when a logo is replaced or removed. */
  form?: FormData
  /** Present for text-only edits (JSON). */
  body?: UpdateTournamentBody
}

export function useUpdateTournamentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, form, body }: UpdateTournamentVariables) =>
      apiWrite(tournamentApiPath(id), {
        method: 'PATCH',
        form,
        body,
        schema: tournamentDetailResponseSchema,
      }),
    onSuccess: (response) => {
      const id = response.data.tournament.id
      queryClient.invalidateQueries({ queryKey: tournamentKeys.detail(id) })
      queryClient.invalidateQueries({ queryKey: tournamentKeys.list() })
    },
  })
}

/** Activation changes the sidebar and every active-tournament-dependent read. */
export function useActivateTournamentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string | number) =>
      apiWrite(`${tournamentApiPath(id)}/activate`, {
        method: 'POST',
        schema: tournamentCommandResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries(),
  })
}

export function useDeleteTournamentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string | number) =>
      apiWrite(tournamentApiPath(id), {
        method: 'DELETE',
        schema: tournamentCommandResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries(),
  })
}

export function useTournamentDataMutation() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'seed' | 'clear-data' }) =>
      apiWrite(`${tournamentApiPath(id)}/${action}`, {
        method: 'POST',
        schema: tournamentCommandResponseSchema,
      }),
    onSuccess: () => client.invalidateQueries(),
  })
}
