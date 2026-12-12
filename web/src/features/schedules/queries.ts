/**
 * Schedule queries for the tournament in the URL (`/turnamen/$tid/...`).
 * Keys start with the schedule kind and carry the tournament id, so two
 * tournaments never share a cache entry.
 */
import { useQuery } from '@tanstack/react-query'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'

/** Tanding schedule with the optional `kelas` filter (`all` or a kelas id). */
export function useJadwalTandingQuery(kelas: string | null) {
  const tid = useTid()
  return useQuery({
    queryKey: ['jadwal-tanding', tid, kelas],
    queryFn: ({ signal }) =>
      unwrap(api.turnamen({ tid }).schedules.tanding.get({ query: { kelas: kelas ?? undefined }, fetch: { signal } })),
  })
}

/** Seni appearance table with the optional `kategori` filter. */
export function useJadwalSeniQuery(kategori: string | null) {
  const tid = useTid()
  return useQuery({
    queryKey: ['jadwal-seni', tid, kategori],
    queryFn: ({ signal }) =>
      unwrap(api.turnamen({ tid }).schedules.seni.get({ query: { kategori: kategori ?? undefined }, fetch: { signal } })),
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
    queryFn: ({ signal }) =>
      nomorPool === null
        ? unwrap(api.turnamen({ tid }).schedules.seni.pools.get({ fetch: { signal } }))
        : unwrap(
            api.turnamen({ tid }).schedules.seni.pools({ nomor_pool: encodeURIComponent(nomorPool) }).get({ fetch: { signal } }),
          ),
    retry: false,
  })
}
