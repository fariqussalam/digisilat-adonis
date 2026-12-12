/**
 * Schedule mutations for the tournament in the URL: generate, settings and
 * match PATCH, resets.
 *
 * Each write invalidates the matching schedule query (`['jadwal-tanding', tid, …]`
 * / `['jadwal-seni', tid, …]`) plus the tournament list (the generated flags and
 * the arena/pool counters live on the tournament row), so the screen refreshes
 * without a full page reload.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  scheduleCommandResponseSchema,
  scheduleGenerateResponseSchema,
  type SeniMatchBody,
  type SeniSettingsBody,
  type TandingMatchBody,
  type TandingSettingsBody,
} from '@shared/jadwal'
import { apiWrite } from '../../lib/api-client'
import { apiBase, useTid } from '../../lib/tournament'

type ScheduleKind = 'tanding' | 'seni'

export function useGenerateScheduleMutation(kind: ScheduleKind) {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      apiWrite(`${apiBase(tid)}/schedules/${kind}/generate`, {
        method: 'POST',
        schema: scheduleGenerateResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, tid, kind),
  })
}

export function useUpdateTandingSettingsMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: TandingSettingsBody) =>
      apiWrite(`${apiBase(tid)}/schedules/tanding/settings`, {
        method: 'PATCH',
        body,
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'tanding'),
  })
}

export function useUpdateTandingMatchMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: string | number; body: TandingMatchBody }) =>
      apiWrite(`${apiBase(tid)}/schedules/tanding/matches/${encodeURIComponent(String(id))}`, {
        method: 'PATCH',
        body,
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'tanding'),
    // A 409 means the row changed under us: refetch so the dialog shows the
    // latest state before the operator resubmits.
    onError: () => invalidateSchedule(queryClient, tid, 'tanding'),
  })
}

export function useResetTandingScheduleMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      apiWrite(`${apiBase(tid)}/schedules/tanding/reset`, {
        method: 'POST',
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'tanding'),
  })
}

export function useUpdateSeniSettingsMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: SeniSettingsBody) =>
      apiWrite(`${apiBase(tid)}/schedules/seni/settings`, {
        method: 'PATCH',
        body,
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'seni'),
  })
}

export function useUpdateSeniMatchMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: string | number; body: SeniMatchBody }) =>
      apiWrite(`${apiBase(tid)}/schedules/seni/matches/${encodeURIComponent(String(id))}`, {
        method: 'PATCH',
        body,
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'seni'),
    onError: () => invalidateSchedule(queryClient, tid, 'seni'),
  })
}

export function useResetSeniPoolsMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      apiWrite(`${apiBase(tid)}/schedules/seni/reset-pool`, {
        method: 'POST',
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'seni'),
  })
}

export function useResetSeniPerformersMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      apiWrite(`${apiBase(tid)}/schedules/seni/reset-penampil`, {
        method: 'POST',
        schema: scheduleCommandResponseSchema,
      }),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'seni'),
  })
}

function invalidateSchedule(
  queryClient: ReturnType<typeof useQueryClient>,
  tid: number,
  kind: ScheduleKind,
): void {
  queryClient.invalidateQueries({ queryKey: [`jadwal-${kind}`, tid] })
  queryClient.invalidateQueries({ queryKey: ['tournaments'] })
}
