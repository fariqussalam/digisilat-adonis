import { useQuery } from '@tanstack/react-query'
import type {
  PesertaOfficialListResponse,
  PesertaSeniListResponse,
  PesertaTandingListResponse,
  PesertaType,
} from '@shared/peserta'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'

export const pesertaQueryKeys = {
  all: (tid: number) => ['peserta', tid] as const,
  list: (tid: number, type: PesertaType) => [...pesertaQueryKeys.all(tid), type] as const,
  form: (tid: number, type: PesertaType, id: string | null) =>
    [...pesertaQueryKeys.all(tid), type, 'form', id] as const,
  groupForm: (tid: number, type: 'tanding' | 'seni') =>
    [...pesertaQueryKeys.all(tid), type, 'group-form'] as const,
}

// The server's list route `/participants/:type` declares one union response for
// all three types, so each hook narrows it to the shape its type returns.
// Narrowing is a type assertion only (no runtime check); the server validates its own responses.

export function usePesertaTandingQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: pesertaQueryKeys.list(tid, 'tanding'),
    queryFn: async ({ signal }) =>
      (await unwrap(api.turnamen({ tid }).participants({ type: 'tanding' }).get({ fetch: { signal } }))) as PesertaTandingListResponse,
  })
}

export function usePesertaSeniQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: pesertaQueryKeys.list(tid, 'seni'),
    queryFn: async ({ signal }) =>
      (await unwrap(api.turnamen({ tid }).participants({ type: 'seni' }).get({ fetch: { signal } }))) as PesertaSeniListResponse,
  })
}

export function usePesertaOfficialQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: pesertaQueryKeys.list(tid, 'official'),
    queryFn: async ({ signal }) =>
      (await unwrap(api.turnamen({ tid }).participants({ type: 'official' }).get({ fetch: { signal } }))) as PesertaOfficialListResponse,
  })
}

export function usePesertaFormQuery(type: PesertaType, id: string | null) {
  const tid = useTid()
  return useQuery({
    queryKey: pesertaQueryKeys.form(tid, type, id),
    queryFn: async ({ signal }) => {
      if (id === null) {
        return unwrap(api.turnamen({ tid }).participants({ type }).options.get({ fetch: { signal } }))
      }
      return unwrap(
        api.turnamen({ tid }).participants({ type })({ id: encodeURIComponent(id) }).get({ fetch: { signal } }),
      )
    },
  })
}

export function usePesertaGroupFormQuery(type: 'tanding' | 'seni') {
  const tid = useTid()
  return useQuery({
    queryKey: pesertaQueryKeys.groupForm(tid, type),
    queryFn: ({ signal }) =>
      unwrap(api.turnamen({ tid }).participants.groups({ type }).options.get({ fetch: { signal } })),
  })
}
