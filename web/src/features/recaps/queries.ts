/**
 * Recap queries for the tournament in the URL (`/turnamen/$tid/...`).
 * Keys include the tournament id so two tournaments never share a cache entry.
 */
import { useQuery } from '@tanstack/react-query'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'

export const recapKeys = {
  juara: (tid: number) => ['recaps', tid, 'juara'] as const,
  medali: (tid: number) => ['recaps', tid, 'medali'] as const,
  medaliSeni: (tid: number) => ['recaps', tid, 'medali-seni'] as const,
}

export function useRekapJuaraQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: recapKeys.juara(tid),
    queryFn: ({ signal }) => unwrap(api.turnamen({ tid }).recaps.juara.get({ fetch: { signal } })),
  })
}

export function useRekapMedaliQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: recapKeys.medali(tid),
    queryFn: ({ signal }) => unwrap(api.turnamen({ tid }).recaps.medali.get({ fetch: { signal } })),
  })
}

export function useRekapMedaliSeniQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: recapKeys.medaliSeni(tid),
    // The endpoint answers the documented 501; its message is the copy.
    queryFn: ({ signal }) => unwrap(api.turnamen({ tid }).recaps['medali-seni'].get({ fetch: { signal } })),
    retry: false,
  })
}
