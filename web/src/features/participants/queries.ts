/**
 * Participants query options.
 *
 * Same payloads the peserta screens already rendered (list rows, create/edit
 * form options, bulk-form options); only the URLs moved from
 * `/api/v2/screens/peserta/*` to `/api/participants/*`.
 *
 * Keys keep the `['peserta', <type>]` prefix so one invalidation refreshes the
 * list, the form and the bulk options for that type.
 */
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  pesertaApiCollection,
  pesertaApiGroupOptions,
  pesertaApiItem,
  pesertaApiOptions,
  pesertaFormResponseSchema,
  pesertaGroupFormResponseSchema,
  pesertaOfficialListResponseSchema,
  pesertaSeniListResponseSchema,
  pesertaTandingListResponseSchema,
  type PesertaType,
} from '@shared/peserta'
import type { TournamentRow } from '@shared/tournament'
import { fetchScreen } from '../../api'

export const pesertaQueryKeys = {
  all: ['peserta'] as const,
  list: (type: PesertaType) => ['peserta', type] as const,
  form: (type: PesertaType, id: string | null) => ['peserta', type, 'form', id] as const,
  groupForm: (type: 'tanding' | 'seni') => ['peserta', type, 'group-form'] as const,
}

export function usePesertaTandingQuery() {
  return useQuery({
    queryKey: pesertaQueryKeys.list('tanding'),
    queryFn: ({ signal }) =>
      fetchScreen(pesertaApiCollection('tanding'), pesertaTandingListResponseSchema, { signal }),
  })
}

export function usePesertaSeniQuery() {
  return useQuery({
    queryKey: pesertaQueryKeys.list('seni'),
    queryFn: ({ signal }) =>
      fetchScreen(pesertaApiCollection('seni'), pesertaSeniListResponseSchema, { signal }),
  })
}

export function usePesertaOfficialQuery() {
  return useQuery({
    queryKey: pesertaQueryKeys.list('official'),
    queryFn: ({ signal }) =>
      fetchScreen(pesertaApiCollection('official'), pesertaOfficialListResponseSchema, { signal }),
  })
}

/**
 * Create (`id: null` → `/options`) or edit (`/:id`) payload. The loader validates
 * `type` and answers 404 for a missing edit row.
 */
export function usePesertaFormQuery(type: PesertaType, id: string | null) {
  return useQuery({
    queryKey: pesertaQueryKeys.form(type, id),
    queryFn: ({ signal }) =>
      fetchScreen(
        id === null ? pesertaApiOptions(type) : pesertaApiItem(type, id),
        pesertaFormResponseSchema,
        { signal },
      ),
  })
}

/** Bulk-add options: `tanding` (kelas rows) or `seni` (kategori rows). */
export function usePesertaGroupFormQuery(type: 'tanding' | 'seni') {
  return useQuery({
    queryKey: pesertaQueryKeys.groupForm(type),
    queryFn: ({ signal }) =>
      fetchScreen(pesertaApiGroupOptions(type), pesertaGroupFormResponseSchema, { signal }),
  })
}

/**
 * Legacy `requireTournament`: redirect to `/tournament` when the payload says
 * no tournament is active.
 */
export function useTournamentRedirect(tournament: TournamentRow | null | undefined): void {
  const navigate = useNavigate()

  useEffect(() => {
    if (tournament !== null) return
    void navigate({ to: '/tournament', replace: true })
  }, [navigate, tournament])
}
