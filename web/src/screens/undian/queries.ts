/**
 * Screen queries for the undian pages.
 *
 * The endpoint paths and zod contracts live in `shared/undian.ts`, so the Bun
 * loader and the React client cannot drift. Filter values stay in the URL
 * query string, like the legacy `js-auto-submit` form (`?kelas=` / `?kategori=`).
 *
 * These hooks stay local to the undian workstream: `web/src/queries.ts` and
 * `web/src/api.ts` are shared seams owned elsewhere.
 */
import { useQuery } from '@tanstack/react-query'
import {
  UNDIAN_BAGAN_SCREEN_PATH,
  UNDIAN_SENI_SCREEN_PATH,
  UNDIAN_TANDING_SCREEN_PATH,
  undianBaganResponseSchema,
  undianSeniResponseSchema,
  undianTandingResponseSchema,
} from '@shared/undian'
import { fetchScreen } from '../../api'
import { parseBracketTemplate } from '../../components/bracket/bracketData'

/** Append `?name=value` only when a filter is actually selected. */
function withQuery(path: string, name: string, value: string | undefined): string {
  return value ? `${path}?${name}=${encodeURIComponent(value)}` : path
}

export const undianTandingQueryKey = (kelas: string | undefined) =>
  ['undian-tanding', kelas ?? null] as const

export function useUndianTandingQuery(kelas: string | undefined) {
  return useQuery({
    queryKey: undianTandingQueryKey(kelas),
    queryFn: ({ signal }) =>
      fetchScreen(withQuery(UNDIAN_TANDING_SCREEN_PATH, 'kelas', kelas), undianTandingResponseSchema, {
        signal,
      }),
  })
}

export const undianSeniQueryKey = (kategori: string | undefined) =>
  ['undian-seni', kategori ?? null] as const

export function useUndianSeniQuery(kategori: string | undefined) {
  return useQuery({
    queryKey: undianSeniQueryKey(kategori),
    queryFn: ({ signal }) =>
      fetchScreen(
        withQuery(UNDIAN_SENI_SCREEN_PATH, 'kategori', kategori),
        undianSeniResponseSchema,
        { signal },
      ),
  })
}

export function useUndianBaganQuery() {
  return useQuery({
    queryKey: ['undian-bagan'] as const,
    queryFn: ({ signal }) =>
      fetchScreen(UNDIAN_BAGAN_SCREEN_PATH, undianBaganResponseSchema, { signal }),
  })
}


/**
 * Legacy `/undian/bagan` source: `initContohBagan` XHR-fetched the static
 * `/template-bagan.json` (sizes 2..50), not the `TEMPLATE_BAGAN` setting (which
 * only ships 2..19). The screen tries the static file first and falls back to
 * the API setting, so the gallery keeps the legacy 2..50 coverage.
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
