/**
 * Screen queries for the undian pages of the tournament in the URL.
 *
 * The zod contracts live in `shared/undian.ts`, so the server loader and the
 * React client cannot drift. Filter values stay in the URL query string
 * (`?kelas=` / `?kategori=`). Keys include the tournament id.
 */
import { useQuery } from '@tanstack/react-query'
import { parseBracketTemplate } from '../../components/bracket/bracketData'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'

/** Send the filter only when one is actually selected (an empty value means none). */
function filterQuery<K extends string>(name: K, value: string | undefined): Record<K, string> | undefined {
  return value ? ({ [name]: value } as Record<K, string>) : undefined
}

export const undianTandingQueryKey = (tid: number, kelas: string | undefined) =>
  ['undian-tanding', tid, kelas ?? null] as const

export function useUndianTandingQuery(kelas: string | undefined) {
  const tid = useTid()
  return useQuery({
    queryKey: undianTandingQueryKey(tid, kelas),
    queryFn: ({ signal }) =>
      unwrap(api.turnamen({ tid }).draws.tanding.get({ query: filterQuery('kelas', kelas), fetch: { signal } })),
  })
}

export const undianSeniQueryKey = (tid: number, kategori: string | undefined) =>
  ['undian-seni', tid, kategori ?? null] as const

export function useUndianSeniQuery(kategori: string | undefined) {
  const tid = useTid()
  return useQuery({
    queryKey: undianSeniQueryKey(tid, kategori),
    queryFn: ({ signal }) =>
      unwrap(api.turnamen({ tid }).draws.seni.get({ query: filterQuery('kategori', kategori), fetch: { signal } })),
  })
}

export function useUndianBaganQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: ['undian-bagan', tid] as const,
    queryFn: ({ signal }) => unwrap(api.turnamen({ tid }).draws.brackets.get({ fetch: { signal } })),
  })
}

/**
 * Gallery source: the static `/template-bagan.json` covers sizes 2..50, while
 * the `TEMPLATE_BAGAN` setting only covers 2..19. The gallery tries the file
 * first and falls back to the setting (see `UndianBagan`).
 */
export function useBracketGalleryTemplateQuery() {
  return useQuery({
    queryKey: ['undian-bagan-static-template'] as const,
    queryFn: async ({ signal }) => {
      const response = await fetch('/template-bagan.json', {
        signal,
        headers: { accept: 'application/json' },
      })
      if (!response.ok) {
        throw new Error(`Template bagan statis tidak tersedia (HTTP ${response.status}).`)
      }
      return parseBracketTemplate(await response.text())
    },
    staleTime: Infinity,
    retry: false,
  })
}
