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
import type { SeniMatchBody, SeniSettingsBody, TandingMatchBody, TandingSettingsBody } from '@shared/jadwal'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'

type ScheduleKind = 'tanding' | 'seni'

export function useGenerateScheduleMutation(kind: ScheduleKind) {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      unwrap(
        kind === 'tanding'
          ? api.turnamen({ tid }).schedules.tanding.generate.post()
          : api.turnamen({ tid }).schedules.seni.generate.post(),
      ),
    onSuccess: () => invalidateSchedule(queryClient, tid, kind),
  })
}

export function useUpdateTandingSettingsMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: TandingSettingsBody) => unwrap(api.turnamen({ tid }).schedules.tanding.settings.patch(body)),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'tanding'),
  })
}

export function useUpdateTandingMatchMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: string | number; body: TandingMatchBody }) =>
      unwrap(api.turnamen({ tid }).schedules.tanding.matches({ id: encodeURIComponent(String(id)) }).patch(body)),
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
    mutationFn: () => unwrap(api.turnamen({ tid }).schedules.tanding.reset.post()),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'tanding'),
  })
}

export function useUpdateSeniSettingsMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: SeniSettingsBody) => unwrap(api.turnamen({ tid }).schedules.seni.settings.patch(body)),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'seni'),
  })
}

export function useUpdateSeniMatchMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: string | number; body: SeniMatchBody }) =>
      unwrap(api.turnamen({ tid }).schedules.seni.matches({ id: encodeURIComponent(String(id)) }).patch(body)),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'seni'),
    onError: () => invalidateSchedule(queryClient, tid, 'seni'),
  })
}

export function useResetSeniPoolsMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(api.turnamen({ tid }).schedules.seni['reset-pool'].post()),
    onSuccess: () => invalidateSchedule(queryClient, tid, 'seni'),
  })
}

export function useResetSeniPerformersMutation() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(api.turnamen({ tid }).schedules.seni['reset-penampil'].post()),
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
