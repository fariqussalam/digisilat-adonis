/**
 * React Query loaders for the tanding live screens.
 *
 * One query per URL-scoped screen; the loader is the only source of
 * server-resolved data (ids, tournament header, match meta and the first
 * `data-pertandingan` payload). Live changes arrive via the socket, never by
 * polling, so `staleTime` is infinite and refetches are explicit (refresh flow,
 * start/stop).
 */
import { useQuery } from '@tanstack/react-query'
import type { TandingHalamanName } from '@shared/live'
import { ApiError } from '../../api'
import { api, unwrap } from '../eden'
import { useTid } from '../tournament'

export function tandingGelanggangQueryKey(tournamentId: number, nomorGelanggang: string) {
  return ['live-tanding', tournamentId, 'gelanggang', nomorGelanggang] as const
}

export function tandingHalamanQueryKey(
  tournamentId: number,
  nomorGelanggang: string,
  halaman: TandingHalamanName,
  search = '',
) {
  return ['live-tanding', tournamentId, 'halaman', nomorGelanggang, halaman, search] as const
}

/**
 * Browser query string forwarded to the loader. The role screens need
 * `?for_printed=1` (print mode) and `?nomor_juri=N` (judge slot); without this
 * the loader would always resolve a normal, socket-enabled screen.
 */
function currentSearch(): string {
  return typeof window === 'undefined' ? '' : window.location.search
}

/**
 * `?a=1&b=2` as the flat record Eden sends as the query. A repeated key keeps its
 * first value, the same rule the server applies when it reads these screens.
 */
function queryFromSearch(search: string): Record<string, string> {
  const first = new Map<string, string>()
  for (const [key, value] of new URLSearchParams(search)) if (!first.has(key)) first.set(key, value)
  return Object.fromEntries(first)
}

/** `/api/turnamen/:tid/live/tanding/arenas/:nomor` — the operator page. */
export function useTandingGelanggangScreen(nomorGelanggang: string) {
  const tid = useTid()
  return useQuery({
    queryKey: tandingGelanggangQueryKey(tid, nomorGelanggang),
    queryFn: ({ signal }) =>
      unwrap(api.turnamen({ tid }).live.tanding.arenas({ nomor: nomorGelanggang }).get({ fetch: { signal } })),
    staleTime: Infinity,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 1,
  })
}

/** `/api/turnamen/:tid/live/tanding/arenas/:nomor/:halaman` — one role screen. */
export function useTandingHalamanScreen(
  nomorGelanggang: string,
  halaman: TandingHalamanName,
  options: { enabled?: boolean; search?: string } = {},
) {
  const tid = useTid()
  const search = options.search ?? currentSearch()
  return useQuery({
    queryKey: tandingHalamanQueryKey(tid, nomorGelanggang, halaman, search),
    queryFn: ({ signal }) =>
      unwrap(
        api.turnamen({ tid }).live.tanding.arenas({ nomor: nomorGelanggang })({ halaman }).get({
          query: queryFromSearch(search),
          fetch: { signal },
        }),
      ),
    staleTime: Infinity,
    enabled: options.enabled ?? true,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 1,
  })
}
