/**
 * Participants mutations (typed API).
 *
 * All writes invalidate the `['peserta', <type>]` subtree, which covers the
 * list, the form options and any open edit query. The bulk mutation also
 * invalidates the other type when relevant? No — tanding and seni are separate
 * tables, so only the written type refreshes.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  pesertaApiCollection,
  pesertaApiGroups,
  pesertaApiItem,
  pesertaCommandResponseSchema,
  pesertaGroupResultResponseSchema,
  pesertaResourceResponseSchema,
  type PesertaGroupWriteBody,
  type PesertaType,
  type PesertaWriteBody,
} from '@shared/peserta'
import { apiWrite } from '../../lib/api-client'
import { pesertaQueryKeys } from './queries'

function invalidateType(
  queryClient: ReturnType<typeof useQueryClient>,
  type: PesertaType,
): void {
  queryClient.invalidateQueries({ queryKey: pesertaQueryKeys.list(type) })
}

export function useCreatePesertaMutation(type: PesertaType) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ body, tournamentId }: { body: PesertaWriteBody; tournamentId: number }) =>
      apiWrite(pesertaApiCollection(type), {
        method: 'POST',
        tournamentId,
        body,
        schema: pesertaResourceResponseSchema,
      }),
    onSuccess: () => invalidateType(queryClient, type),
  })
}

export interface UpdatePesertaVariables {
  id: string | number
  body: PesertaWriteBody
  tournamentId: number
}

export function useUpdatePesertaMutation(type: PesertaType) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body, tournamentId }: UpdatePesertaVariables) =>
      apiWrite(pesertaApiItem(type, id), {
        method: 'PATCH',
        tournamentId,
        body,
        schema: pesertaResourceResponseSchema,
      }),
    onSuccess: () => invalidateType(queryClient, type),
  })
}

export function useDeletePesertaMutation(type: PesertaType) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, tournamentId }: { id: string | number; tournamentId: number }) =>
      apiWrite(pesertaApiItem(type, id), {
        method: 'DELETE',
        tournamentId,
        schema: pesertaCommandResponseSchema,
      }),
    onSuccess: () => invalidateType(queryClient, type),
  })
}

export interface CreateGroupVariables {
  type: 'tanding' | 'seni'
  body: PesertaGroupWriteBody
  tournamentId: number
}

export function useCreatePesertaGroupMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ type, body, tournamentId }: CreateGroupVariables) =>
      apiWrite(pesertaApiGroups(type), {
        method: 'POST',
        tournamentId,
        body,
        schema: pesertaGroupResultResponseSchema,
      }),
    onSuccess: (_result, variables) => invalidateType(queryClient, variables.type),
  })
}
