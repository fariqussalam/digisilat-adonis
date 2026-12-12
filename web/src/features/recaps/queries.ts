/**
 * Recap queries for the tournament in the URL (`/turnamen/$tid/...`).
 * Keys include the tournament id so two tournaments never share a cache entry.
 */
import { useQuery } from '@tanstack/react-query'
import { rekapJuaraResponseSchema, rekapMedaliResponseSchema } from '@shared/jadwal'
import { fetchScreen } from '../../api'
import { apiBase, useTid } from '../../lib/tournament'

export const recapKeys = {
  juara: (tid: number) => ['recaps', tid, 'juara'] as const,
  medali: (tid: number) => ['recaps', tid, 'medali'] as const,
  medaliSeni: (tid: number) => ['recaps', tid, 'medali-seni'] as const,
}

export function useRekapJuaraQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: recapKeys.juara(tid),
    queryFn: ({ signal }) => fetchScreen(`${apiBase(tid)}/recaps/juara`, rekapJuaraResponseSchema, { signal }),
  })
}

export function useRekapMedaliQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: recapKeys.medali(tid),
    queryFn: ({ signal }) => fetchScreen(`${apiBase(tid)}/recaps/medali`, rekapMedaliResponseSchema, { signal }),
  })
}

export function useRekapMedaliSeniQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: recapKeys.medaliSeni(tid),
    // The endpoint answers the documented 501; its message is the copy.
    queryFn: ({ signal }) =>
      fetchScreen(`${apiBase(tid)}/recaps/medali-seni`, rekapMedaliResponseSchema, { signal }),
    retry: false,
  })
}
