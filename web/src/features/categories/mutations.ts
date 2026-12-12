/** Category mutations for the tournament in the URL. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { KategoriType, KategoriWriteBody } from '@shared/kategori'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'
import { categoryKeys } from './queries'

export function useCreateCategoryMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ body }: { body: KategoriWriteBody }) => unwrap(api.turnamen({ tid }).categories.post(body)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: categoryKeys.list(tid) }),
  })
}

export interface UpdateCategoryVariables {
  type: KategoriType
  id: string | number
  body: KategoriWriteBody
}

export function useUpdateCategoryMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ type, id, body }: UpdateCategoryVariables) =>
      unwrap(api.turnamen({ tid }).categories({ type })({ id }).patch(body)),
    onSuccess: (_response, variables) => {
      queryClient.invalidateQueries({ queryKey: categoryKeys.list(tid) })
      queryClient.invalidateQueries({ queryKey: categoryKeys.detail(tid, variables.type, variables.id) })
    },
  })
}

export function useDeleteCategoryMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ type, id }: { type: KategoriType; id: string | number }) =>
      unwrap(api.turnamen({ tid }).categories({ type })({ id }).delete()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: categoryKeys.list(tid) }),
  })
}
