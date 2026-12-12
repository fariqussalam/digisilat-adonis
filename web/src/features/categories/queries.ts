/**
 * Category query options.
 *
 * The list payload is the one the kategori screen already rendered (active
 * tournament + KONTINGEN/KELAS groups + seni rows); the difference is the URL:
 * `/api/categories` instead of the legacy `/api/v2/screens/kategori`.
 *
 * Detail keys include the category type, because ids are only unique inside one
 * of the four master tables.
 */
import { useQuery } from '@tanstack/react-query'
import {
  KATEGORI_API_PATH,
  kategoriListResponseSchema,
  kategoriResourceResponseSchema,
  type KategoriType,
} from '@shared/kategori'
import { fetchScreen } from '../../api'

export const categoryKeys = {
  all: ['categories'] as const,
  list: () => [...categoryKeys.all, 'list'] as const,
  detail: (type: KategoriType, id: string | number) =>
    [...categoryKeys.all, 'detail', type, String(id)] as const,
}

export function useCategoriesQuery() {
  return useQuery({
    queryKey: categoryKeys.list(),
    queryFn: ({ signal }) => fetchScreen(KATEGORI_API_PATH, kategoriListResponseSchema, { signal }),
  })
}

export function useCategoryQuery(type: KategoriType, id: string) {
  return useQuery({
    queryKey: categoryKeys.detail(type, id),
    queryFn: ({ signal }) =>
      fetchScreen(`${KATEGORI_API_PATH}/${type}/${id}`, kategoriResourceResponseSchema, { signal }),
    enabled: id !== '',
  })
}
