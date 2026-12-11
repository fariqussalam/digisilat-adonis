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
import {
  tandingGelanggangScreenResponseSchema,
  tandingHalamanScreenResponseSchema,
  tandingGelanggangScreenUrl,
  tandingHalamanScreenUrl,
  type TandingHalamanName,
} from '@shared/live'
import { ApiError, fetchScreen } from '../../api'

export function tandingGelanggangQueryKey(nomorGelanggang: string) {
  return ['live-tanding', 'gelanggang', nomorGelanggang] as const
}

export function tandingHalamanQueryKey(
  nomorGelanggang: string,
  halaman: TandingHalamanName,
  search = '',
) {
  return ['live-tanding', 'halaman', nomorGelanggang, halaman, search] as const
}

/**
 * Browser query string forwarded to the loader. The role screens need
 * `?for_printed=1` (print mode) and `?nomor_juri=N` (judge slot); without this
 * the loader would always resolve a normal, socket-enabled screen.
 */
function currentSearch(): string {
  return typeof window === 'undefined' ? '' : window.location.search
}

/** `/api/v2/screens/tanding/gelanggang/:nomor` — the operator page. */
export function useTandingGelanggangScreen(nomorGelanggang: string) {
  return useQuery({
    queryKey: tandingGelanggangQueryKey(nomorGelanggang),
    queryFn: ({ signal }) =>
      fetchScreen(tandingGelanggangScreenUrl(nomorGelanggang), tandingGelanggangScreenResponseSchema, {
        signal,
      }),
    staleTime: Infinity,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 1,
  })
}

/** `/api/v2/screens/tanding/halaman/:nomor/:halaman` — one role screen. */
export function useTandingHalamanScreen(
  nomorGelanggang: string,
  halaman: TandingHalamanName,
  options: { enabled?: boolean; search?: string } = {},
) {
  const search = options.search ?? currentSearch()
  return useQuery({
    queryKey: tandingHalamanQueryKey(nomorGelanggang, halaman, search),
    queryFn: ({ signal }) =>
      fetchScreen(
        `${tandingHalamanScreenUrl(nomorGelanggang, halaman)}${search}`,
        tandingHalamanScreenResponseSchema,
        { signal },
      ),
    staleTime: Infinity,
    enabled: options.enabled ?? true,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 1,
  })
}
