/**
 * Participant queries for the tournament in the URL (`/turnamen/$tid/...`).
 *
 * Keys start with the tournament id, so two tournaments never share a cache
 * entry. Each type (`tanding`, `seni`, `official`) has its own subtree.
 */
import { useQuery } from '@tanstack/react-query'
import {
  pesertaFormResponseSchema,
  pesertaGroupFormResponseSchema,
  pesertaOfficialListResponseSchema,
  pesertaSeniListResponseSchema,
  pesertaTandingListResponseSchema,
  type PesertaType,
} from '@shared/peserta'
import { fetchScreen } from '../../api'
import { apiBase, useTid } from '../../lib/tournament'

export const pesertaQueryKeys = {
  all: (tid: number) => ['peserta', tid] as const,
  list: (tid: number, type: PesertaType) => [...pesertaQueryKeys.all(tid), type] as const,
  form: (tid: number, type: PesertaType, id: string | null) =>
    [...pesertaQueryKeys.all(tid), type, 'form', id] as const,
  groupForm: (tid: number, type: 'tanding' | 'seni') =>
    [...pesertaQueryKeys.all(tid), type, 'group-form'] as const,
}

export function usePesertaTandingQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: pesertaQueryKeys.list(tid, 'tanding'),
    queryFn: ({ signal }) =>
      fetchScreen(`${apiBase(tid)}/participants/tanding`, pesertaTandingListResponseSchema, { signal }),
  })
}

export function usePesertaSeniQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: pesertaQueryKeys.list(tid, 'seni'),
    queryFn: ({ signal }) =>
      fetchScreen(`${apiBase(tid)}/participants/seni`, pesertaSeniListResponseSchema, { signal }),
  })
}

export function usePesertaOfficialQuery() {
  const tid = useTid()
  return useQuery({
    queryKey: pesertaQueryKeys.list(tid, 'official'),
    queryFn: ({ signal }) =>
      fetchScreen(`${apiBase(tid)}/participants/official`, pesertaOfficialListResponseSchema, { signal }),
  })
}

/**
 * Create (`id: null` → `/options`) or edit (`/:id`) payload. The server answers
 * 404 for an edit row that is not in this tournament.
 */
export function usePesertaFormQuery(type: PesertaType, id: string | null) {
  const tid = useTid()
  return useQuery({
    queryKey: pesertaQueryKeys.form(tid, type, id),
    queryFn: ({ signal }) =>
      fetchScreen(
        id === null
          ? `${apiBase(tid)}/participants/${type}/options`
          : `${apiBase(tid)}/participants/${type}/${encodeURIComponent(id)}`,
        pesertaFormResponseSchema,
        { signal },
      ),
  })
}

/** Bulk-add options: `tanding` (kelas rows) or `seni` (kategori rows). */
export function usePesertaGroupFormQuery(type: 'tanding' | 'seni') {
  const tid = useTid()
  return useQuery({
    queryKey: pesertaQueryKeys.groupForm(tid, type),
    queryFn: ({ signal }) =>
      fetchScreen(
        `${apiBase(tid)}/participants/groups/${type}/options`,
        pesertaGroupFormResponseSchema,
        { signal },
      ),
  })
}
