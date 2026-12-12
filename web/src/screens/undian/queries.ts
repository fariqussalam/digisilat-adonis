/**
 * Screen queries for the undian pages of the tournament in the URL.
 *
 * The zod contracts live in `shared/undian.ts`, so the server loader and the
 * React client cannot drift. Filter values stay in the URL query string
 * (`?kelas=` / `?kategori=`). Keys include the tournament id.
 */
import { useQuery } from '@tanstack/react-query'
import {
  undianBaganResponseSchema,
  undianSeniResponseSchema,
  undianTandingResponseSchema,
} from '@shared/undian'
import { fetchScreen } from '../../api'
import { parseBracketTemplate } from '../../components/bracket/bracketData'
import { apiBase, useTid } from '../../lib/tournament'

/** Append `?name=value` only when a filter is actually selected. */
function withQuery(path: string, name: string, value: string | undefined): string {
  return value ? `${path}?${name}=${encodeURIComponent(value)}` : path
}

export const undianTandingQueryKey = (tid: number, kelas: string | undefined) =>
  ['undian-tanding', tid, kelas ?? null] as const

export function useUndianTandingQuery(kelas: string | undefined) {
  const tid = useTid()
  return useQuery({
    queryKey: undianTandingQueryKey(tid, kelas),
    queryFn: ({ signal }) =>
      fetchScreen(
        withQuery(`${apiBase(tid)}/draws/tanding`, 'kelas', kelas),
        undianTandingResponseSchema,
        { signal },
      ),
  })
}

export const undianSeniQueryKey = (tid: number, kategori: string | undefined) =>
  ['undian-seni', tid, kategori ?? null] as const

export function useUndianSeniQuery(kategori: string | undefined) {
  const tid = useTid()
  return useQuery({
    queryKey: undianSeniQueryKey(tid, kategori),
    queryFn: ({ signal }) =>
      fetchScreen(
        withQuery(`${apiBase(tid)}/draws/seni`, 'kategori', kategori),
        undianSeniResponseSchema,
        { signal },
      ),
  })
}

export function useUndianBaganQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: ['undian-bagan', tid] as const,
    queryFn: ({ signal }) =>
      fetchScreen(`${apiBase(tid)}/draws/brackets`, undianBaganResponseSchema, { signal }),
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
