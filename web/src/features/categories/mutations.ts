/**
 * Category mutations (typed API).
 *
 * Create/update/delete all invalidate the list; detail invalidation is scoped
 * by `(type, id)` so editing "Kelas 3" never touches "Kontingen 3".
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  KATEGORI_API_PATH,
  kategoriCommandResponseSchema,
  kategoriResourceResponseSchema,
  type KategoriType,
  type KategoriWriteBody,
} from '@shared/kategori'
import { apiWrite } from '../../lib/api-client'
import { categoryKeys } from './queries'

export function useCreateCategoryMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ body, tournamentId }: { body: KategoriWriteBody; tournamentId: number }) =>
      apiWrite(KATEGORI_API_PATH, {
        method: 'POST',
        tournamentId,
        body,
        schema: kategoriResourceResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: categoryKeys.list() }),
  })
}

export interface UpdateCategoryVariables {
  type: KategoriType
  id: string | number
  body: KategoriWriteBody
  tournamentId: number
}

export function useUpdateCategoryMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ type, id, body, tournamentId }: UpdateCategoryVariables) =>
      apiWrite(`${KATEGORI_API_PATH}/${type}/${encodeURIComponent(String(id))}`, {
        method: 'PATCH',
        tournamentId,
        body,
        schema: kategoriResourceResponseSchema,
      }),
    onSuccess: (response, variables) => {
      queryClient.invalidateQueries({ queryKey: categoryKeys.list() })
      queryClient.invalidateQueries({
        queryKey: categoryKeys.detail(variables.type, variables.id),
      })
      void response
    },
  })
}

export function useDeleteCategoryMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ type, id, tournamentId }: { type: KategoriType; id: string | number; tournamentId: number }) =>
      apiWrite(`${KATEGORI_API_PATH}/${type}/${encodeURIComponent(String(id))}`, {
        method: 'DELETE',
        tournamentId,
        schema: kategoriCommandResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: categoryKeys.list() }),
  })
}
