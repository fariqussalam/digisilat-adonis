/**
 * Participant mutations (typed API) for the tournament in the URL.
 *
 * Every write invalidates the `['peserta', tid, <type>]` subtree it changes:
 * the list, the form options and any open edit query. Tanding and seni are
 * separate tables, so a write refreshes only its own type.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { PesertaGroupWriteBody, PesertaType, PesertaWriteBody } from '@shared/peserta'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'
import { pesertaQueryKeys } from './queries'

export function useCreatePesertaMutation(type: PesertaType) {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ body }: { body: PesertaWriteBody }) =>
      unwrap(api.turnamen({ tid }).participants({ type }).post(body)),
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
      unwrap(api.turnamen({ tid }).participants({ type })({ id: encodeURIComponent(String(id)) }).patch(body)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: pesertaQueryKeys.list(tid, type) }),
  })
}

export function useDeletePesertaMutation(type: PesertaType) {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id }: { id: string | number }) =>
      unwrap(api.turnamen({ tid }).participants({ type })({ id: encodeURIComponent(String(id)) }).delete()),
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
      unwrap(api.turnamen({ tid }).participants.groups({ type }).post(body)),
    onSuccess: (_result, variables) =>
      queryClient.invalidateQueries({ queryKey: pesertaQueryKeys.list(tid, variables.type) }),
  })
}
