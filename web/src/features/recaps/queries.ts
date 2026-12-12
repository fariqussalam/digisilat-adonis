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

export function useRekapMedaliQuery(seni = false) {
  const tid = useTid()
  return useQuery({
    queryKey: seni ? recapKeys.medaliSeni(tid) : recapKeys.medali(tid),
    queryFn: ({ signal }) => unwrap(api.turnamen({ tid }).recaps[seni ? 'medali-seni' : 'medali'].get({ fetch: { signal } })),
  })
}
