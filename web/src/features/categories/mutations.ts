/** Category mutations for the tournament in the URL. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  kategoriCommandResponseSchema,
  kategoriResourceResponseSchema,
  type KategoriType,
  type KategoriWriteBody,
} from '@shared/kategori'
import { apiWrite } from '../../lib/api-client'
import { apiBase, useTid } from '../../lib/tournament'
import { categoryKeys } from './queries'

export function useCreateCategoryMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ body }: { body: KategoriWriteBody }) =>
      apiWrite(`${apiBase(tid)}/categories`, { method: 'POST', body, schema: kategoriResourceResponseSchema }),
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
      apiWrite(`${apiBase(tid)}/categories/${type}/${encodeURIComponent(String(id))}`, {
        method: 'PATCH',
        body,
        schema: kategoriResourceResponseSchema,
      }),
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
      apiWrite(`${apiBase(tid)}/categories/${type}/${encodeURIComponent(String(id))}`, {
        method: 'DELETE',
        schema: kategoriCommandResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: categoryKeys.list(tid) }),
  })
}
