/**
 * Category queries for the tournament in the URL (`/turnamen/$tid/...`).
 * Keys include the tournament id so two tournaments never share a cache entry.
 */
import { useQuery } from '@tanstack/react-query'
import {
  kategoriListResponseSchema,
  kategoriResourceResponseSchema,
  type KategoriType,
} from '@shared/kategori'
import { fetchScreen } from '../../api'
import { apiBase, useTid } from '../../lib/tournament'

export const categoryKeys = {
  all: (tid: number) => ['categories', tid] as const,
  list: (tid: number) => [...categoryKeys.all(tid), 'list'] as const,
  detail: (tid: number, type: KategoriType, id: string | number) =>
    [...categoryKeys.all(tid), 'detail', type, String(id)] as const,
}

export function useCategoriesQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: categoryKeys.list(tid),
    queryFn: ({ signal }) => fetchScreen(`${apiBase(tid)}/categories`, kategoriListResponseSchema, { signal }),
  })
}

export function useCategoryQuery(type: KategoriType, id: string) {
  const tid = useTid()
  return useQuery({
    queryKey: categoryKeys.detail(tid, type, id),
    queryFn: ({ signal }) =>
      fetchScreen(`${apiBase(tid)}/categories/${type}/${id}`, kategoriResourceResponseSchema, { signal }),
    enabled: id !== '',
  })
}
