/**
 * Schedule queries for the tournament in the URL (`/turnamen/$tid/...`).
 * Keys start with the schedule kind and carry the tournament id, so two
 * tournaments never share a cache entry.
 */
import { useQuery } from '@tanstack/react-query'
import {
  jadwalSeniResponseSchema,
  jadwalTandingResponseSchema,
  seniJadwalResponseSchema,
} from '@shared/jadwal'
import { fetchScreen } from '../../api'
import { apiBase, useTid } from '../../lib/tournament'

/** Tanding schedule with the optional `kelas` filter (`all` or a kelas id). */
export function useJadwalTandingQuery(kelas: string | null) {
  const tid = useTid()
  return useQuery({
    queryKey: ['jadwal-tanding', tid, kelas],
    queryFn: ({ signal }) => {
      const query = kelas ? `?kelas=${encodeURIComponent(kelas)}` : ''
      return fetchScreen(`${apiBase(tid)}/schedules/tanding${query}`, jadwalTandingResponseSchema, { signal })
    },
  })
}

/** Seni appearance table with the optional `kategori` filter. */
export function useJadwalSeniQuery(kategori: string | null) {
  const tid = useTid()
  return useQuery({
    queryKey: ['jadwal-seni', tid, kategori],
    queryFn: ({ signal }) => {
      const query = kategori ? `?kategori=${encodeURIComponent(kategori)}` : ''
      return fetchScreen(`${apiBase(tid)}/schedules/seni${query}`, jadwalSeniResponseSchema, { signal })
    },
  })
}

/**
 * Read-only seni pool schedule. `null` is the unfiltered list (`/seni/jadwal`);
 * a number is one pool (`/pertandingan/lihat-jadwal/pool/:nomorPool`).
 */
export function useSeniJadwalQuery(nomorPool: string | null) {
  const tid = useTid()
  return useQuery({
    queryKey: ['seni-jadwal', tid, nomorPool],
    queryFn: ({ signal }) => {
      const path = nomorPool === null ? '/schedules/seni/pools' : `/schedules/seni/pools/${encodeURIComponent(nomorPool)}`
      return fetchScreen(`${apiBase(tid)}${path}`, seniJadwalResponseSchema, { signal })
    },
    retry: false,
  })
}
