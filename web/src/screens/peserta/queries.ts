/**
 * React Query hooks for the peserta screens.
 *
 * Mirrors the `web/src/queries.ts` convention (the file is shared with the
 * tournament area, so this area keeps its own keys). Every request goes through
 * `fetchScreen`, which validates the payload against the shared zod contract
 * before a screen sees it.
 */
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  pesertaFormResponseSchema,
  pesertaFormScreenPath,
  pesertaGroupFormResponseSchema,
  pesertaGroupFormScreenPath,
  pesertaListScreenPath,
  pesertaOfficialListResponseSchema,
  pesertaSeniListResponseSchema,
  pesertaTandingListResponseSchema,
  type PesertaType,
} from '@shared/peserta'
import type { TournamentRow } from '@shared/tournament'
import { fetchScreen } from '../../api'

/** Stable query keys (one per endpoint plus the parameterised forms). */
export const pesertaQueryKeys = {
  tanding: ['peserta', 'tanding'] as const,
  seni: ['peserta', 'seni'] as const,
  official: ['peserta', 'official'] as const,
  form: (type: PesertaType, id: string | null) => ['peserta', 'form', type, id] as const,
  groupForm: (type: 'tanding' | 'seni') => ['peserta', 'group-form', type] as const,
}

export function usePesertaTandingQuery() {
  return useQuery({
    queryKey: pesertaQueryKeys.tanding,
    queryFn: ({ signal }) =>
      fetchScreen(pesertaListScreenPath('tanding'), pesertaTandingListResponseSchema, { signal }),
  })
}

export function usePesertaSeniQuery() {
  return useQuery({
    queryKey: pesertaQueryKeys.seni,
    queryFn: ({ signal }) =>
      fetchScreen(pesertaListScreenPath('seni'), pesertaSeniListResponseSchema, { signal }),
  })
}

export function usePesertaOfficialQuery() {
  return useQuery({
    queryKey: pesertaQueryKeys.official,
    queryFn: ({ signal }) =>
      fetchScreen(pesertaListScreenPath('official'), pesertaOfficialListResponseSchema, { signal }),
  })
}

/**
 * Create/edit form payload. `id` is `null` on create. The endpoint validates
 * `type` (400) and answers 404 when the edit row does not exist, exactly like
 * the Edge `PesertaController.edit`.
 */
export function usePesertaFormQuery(type: PesertaType, id: string | null) {
  return useQuery({
    queryKey: pesertaQueryKeys.form(type, id),
    queryFn: ({ signal }) =>
      fetchScreen(pesertaFormScreenPath(type, id), pesertaFormResponseSchema, { signal }),
  })
}

/**
 * Bulk-add form payload. `tanding` is the `/peserta/create-group/:type` variant
 * (kelas rows); `seni` is `/peserta/create-group-seni` (kategori rows).
 */
export function usePesertaGroupFormQuery(type: 'tanding' | 'seni') {
  return useQuery({
    queryKey: pesertaQueryKeys.groupForm(type),
    queryFn: ({ signal }) =>
      fetchScreen(pesertaGroupFormScreenPath(type), pesertaGroupFormResponseSchema, { signal }),
  })
}

/**
 * Legacy `requireTournament` equivalent: the Edge handlers 302 to `/tournament`
 * when no tournament is active. A JSON loader cannot redirect, so the screen
 * does it client-side as soon as the payload says `tournament: null`.
 */
export function useTournamentRedirect(tournament: TournamentRow | null | undefined): void {
  const navigate = useNavigate()

  useEffect(() => {
    if (tournament !== null) return
    void navigate({ to: '/tournament', replace: true })
  }, [navigate, tournament])
}
