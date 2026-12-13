import { useQuery } from '@tanstack/react-query'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'

export function useJadwalTandingQuery(kelas: string | null) {
  const tid = useTid()
  return useQuery({
    queryKey: ['jadwal-tanding', tid, kelas],
    queryFn: ({ signal }) =>
      unwrap(api.turnamen({ tid }).schedules.tanding.get({ query: { kelas: kelas ?? undefined }, fetch: { signal } })),
  })
}

export function useJadwalSeniQuery(kategori: string | null) {
  const tid = useTid()
  return useQuery({
    queryKey: ['jadwal-seni', tid, kategori],
    queryFn: ({ signal }) =>
      unwrap(api.turnamen({ tid }).schedules.seni.get({ query: { kategori: kategori ?? undefined }, fetch: { signal } })),
  })
}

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
