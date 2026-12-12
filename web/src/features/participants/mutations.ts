/**
 * Participant mutations (typed API) for the tournament in the URL.
 *
 * Every write invalidates the `['peserta', tid, <type>]` subtree it changes:
 * the list, the form options and any open edit query. Tanding and seni are
 * separate tables, so a write refreshes only its own type.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  pesertaCommandResponseSchema,
  pesertaGroupResultResponseSchema,
  pesertaResourceResponseSchema,
  type PesertaGroupWriteBody,
  type PesertaType,
  type PesertaWriteBody,
} from '@shared/peserta'
import { apiWrite } from '../../lib/api-client'
import { apiBase, useTid } from '../../lib/tournament'
import { pesertaQueryKeys } from './queries'

export function useCreatePesertaMutation(type: PesertaType) {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ body }: { body: PesertaWriteBody }) =>
      apiWrite(`${apiBase(tid)}/participants/${type}`, {
        method: 'POST',
        body,
        schema: pesertaResourceResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: pesertaQueryKeys.list(tid, type) }),
  })
}

export interface UpdatePesertaVariables {
  id: string | number
  body: PesertaWriteBody
}

export function useUpdatePesertaMutation(type: PesertaType) {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: UpdatePesertaVariables) =>
      apiWrite(`${apiBase(tid)}/participants/${type}/${encodeURIComponent(String(id))}`, {
        method: 'PATCH',
        body,
        schema: pesertaResourceResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: pesertaQueryKeys.list(tid, type) }),
  })
}

export function useDeletePesertaMutation(type: PesertaType) {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id }: { id: string | number }) =>
      apiWrite(`${apiBase(tid)}/participants/${type}/${encodeURIComponent(String(id))}`, {
        method: 'DELETE',
        schema: pesertaCommandResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: pesertaQueryKeys.list(tid, type) }),
  })
}

export interface CreateGroupVariables {
  type: 'tanding' | 'seni'
  body: PesertaGroupWriteBody
}

export function useCreatePesertaGroupMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ type, body }: CreateGroupVariables) =>
      apiWrite(`${apiBase(tid)}/participants/groups/${type}`, {
        method: 'POST',
        body,
        schema: pesertaGroupResultResponseSchema,
      }),
    onSuccess: (_result, variables) =>
      queryClient.invalidateQueries({ queryKey: pesertaQueryKeys.list(tid, variables.type) }),
  })
}
