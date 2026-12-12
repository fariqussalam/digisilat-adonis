/**
 * Recap query hooks — typed `/api/recaps/*` reads.
 *
 * The recap endpoints are GETs (no CSRF) and reuse the same DTO schemas as the
 * compatibility `/api/v2/screens/rekap-*` routes, so screens only change URL.
 */
import { useQuery } from '@tanstack/react-query'
import {
  REKAP_JUARA_API_PATH,
  REKAP_MEDALI_API_PATH,
  REKAP_MEDALI_SENI_API_PATH,
  rekapJuaraResponseSchema,
  rekapMedaliResponseSchema,
} from '@shared/jadwal'
import { fetchScreen } from '../../api'

export function useRekapJuaraQuery() {
  return useQuery({
    queryKey: ['rekap-juara'],
    queryFn: ({ signal }) =>
      fetchScreen(REKAP_JUARA_API_PATH, rekapJuaraResponseSchema, { signal }),
  })
}

export function useRekapMedaliQuery() {
  return useQuery({
    queryKey: ['rekap-medali'],
    queryFn: ({ signal }) =>
      fetchScreen(REKAP_MEDALI_API_PATH, rekapMedaliResponseSchema, { signal }),
  })
}

export function useRekapMedaliSeniQuery() {
  return useQuery({
    queryKey: ['rekap-medali-seni'],
    // The endpoint answers the documented 501; its message is the copy.
    queryFn: ({ signal }) =>
      fetchScreen(REKAP_MEDALI_SENI_API_PATH, rekapMedaliResponseSchema, { signal }),
    retry: false,
  })
}
