import { useQuery } from '@tanstack/react-query'
import type { TandingHalamanName } from '@shared/live'
import { ApiError } from '../../api'
import { api, unwrap } from '../eden'
import { useTid } from '../tournament'

function tandingGelanggangQueryKey(tournamentId: number, nomorGelanggang: string) {
  return ['live-tanding', tournamentId, 'gelanggang', nomorGelanggang] as const
}

function tandingHalamanQueryKey(
  tournamentId: number,
  nomorGelanggang: string,
  halaman: TandingHalamanName,
  search = '',
) {
  return ['live-tanding', tournamentId, 'halaman', nomorGelanggang, halaman, search] as const
}

function currentSearch(): string {
  return typeof window === 'undefined' ? '' : window.location.search
}

function queryFromSearch(search: string): Record<string, string> {
  const first = new Map<string, string>()
  for (const [key, value] of new URLSearchParams(search)) if (!first.has(key)) first.set(key, value)
  return Object.fromEntries(first)
}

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
