/**
 * Schedule mutations (typed API): generate, settings and match PATCH, resets.
 *
 * Each write invalidates the matching schedule query (`['jadwal-tanding', …]` /
 * `['jadwal-seni', …]`) plus the tournament query (the generated flags and the
 * arena/pool counters live on the tournament row), so the screen refreshes
 * without the legacy full-page reload.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  SCHEDULE_API_PATH,
  scheduleCommandResponseSchema,
  scheduleGenerateResponseSchema,
  type SeniMatchBody,
  type SeniSettingsBody,
  type TandingMatchBody,
  type TandingSettingsBody,
} from '@shared/jadwal'
import { apiWrite } from '../../lib/api-client'

type ScheduleKind = 'tanding' | 'seni'

function invalidateSchedule(
  queryClient: ReturnType<typeof useQueryClient>,
  kind: ScheduleKind,
): void {
  queryClient.invalidateQueries({ queryKey: [`jadwal-${kind}`] })
  queryClient.invalidateQueries({ queryKey: ['tournaments'] })
}

export function useGenerateScheduleMutation(kind: ScheduleKind, tournamentId: number | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      apiWrite(`${SCHEDULE_API_PATH}/${kind}/generate`, {
        method: 'POST',
        tournamentId,
        schema: scheduleGenerateResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, kind),
  })
}

export function useUpdateTandingSettingsMutation(tournamentId: number | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: TandingSettingsBody) =>
      apiWrite(`${SCHEDULE_API_PATH}/tanding/settings`, {
        method: 'PATCH',
        tournamentId,
        body,
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, 'tanding'),
  })
}

export function useUpdateTandingMatchMutation(tournamentId: number | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: string | number; body: TandingMatchBody }) =>
      apiWrite(`${SCHEDULE_API_PATH}/tanding/matches/${encodeURIComponent(String(id))}`, {
        method: 'PATCH',
        tournamentId,
        body,
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, 'tanding'),
    // A 409 means the row changed under us: refetch so the dialog shows the
    // latest state before the operator resubmits.
    onError: () => invalidateSchedule(queryClient, 'tanding'),
  })
}

export function useResetTandingScheduleMutation(tournamentId: number | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      apiWrite(`${SCHEDULE_API_PATH}/tanding/reset`, {
        method: 'POST',
        tournamentId,
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, 'tanding'),
  })
}

export function useUpdateSeniSettingsMutation(tournamentId: number | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: SeniSettingsBody) =>
      apiWrite(`${SCHEDULE_API_PATH}/seni/settings`, {
        method: 'PATCH',
        tournamentId,
        body,
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, 'seni'),
  })
}

export function useUpdateSeniMatchMutation(tournamentId: number | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: string | number; body: SeniMatchBody }) =>
      apiWrite(`${SCHEDULE_API_PATH}/seni/matches/${encodeURIComponent(String(id))}`, {
        method: 'PATCH',
        tournamentId,
        body,
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, 'seni'),
    onError: () => invalidateSchedule(queryClient, 'seni'),
  })
}

export function useResetSeniPoolsMutation(tournamentId: number | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      apiWrite(`${SCHEDULE_API_PATH}/seni/reset-pool`, {
        method: 'POST',
        tournamentId,
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, 'seni'),
  })
}

export function useResetSeniPerformersMutation(tournamentId: number | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      apiWrite(`${SCHEDULE_API_PATH}/seni/reset-penampil`, {
        method: 'POST',
        tournamentId,
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, 'seni'),
  })
}
