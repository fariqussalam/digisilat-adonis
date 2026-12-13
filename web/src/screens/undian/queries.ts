import { useQuery } from '@tanstack/react-query'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'

function filterQuery<K extends string>(name: K, value: string | undefined): Record<K, string> | undefined {
  return value ? ({ [name]: value } as Record<K, string>) : undefined
}

const undianTandingQueryKey = (tid: number, kelas: string | undefined) =>
  ['undian-tanding', tid, kelas ?? null] as const

export function useUndianTandingQuery(kelas: string | undefined) {
  const tid = useTid()
  return useQuery({
    queryKey: undianTandingQueryKey(tid, kelas),
    queryFn: ({ signal }) =>
      unwrap(api.turnamen({ tid }).draws.tanding.get({ query: filterQuery('kelas', kelas), fetch: { signal } })),
  })
}

const undianSeniQueryKey = (tid: number, kategori: string | undefined) =>
  ['undian-seni', tid, kategori ?? null] as const

export function useUndianSeniQuery(kategori: string | undefined) {
  const tid = useTid()
  return useQuery({
    queryKey: undianSeniQueryKey(tid, kategori),
    queryFn: ({ signal }) =>
      unwrap(api.turnamen({ tid }).draws.seni.get({ query: filterQuery('kategori', kategori), fetch: { signal } })),
  })
}
