/**
 * Draw mutations (typed API): redraw, lock, export.
 *
 * Draw/lock invalidate both undian screens (the class filter is part of the key)
 * and the bracket gallery; export only writes a file and returns its name.
 * Writes are never retried automatically (React Query mutation default).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  UNDIAN_API_PATH,
  drawResponseSchema,
  undianApiCommand,
  undianExportResponseSchema,
  undianLockResponseSchema,
  type DrawBody,
} from '@shared/undian'
import { apiWrite } from '../../lib/api-client'

function invalidateDrawReads(queryClient: ReturnType<typeof useQueryClient>): void {
  queryClient.invalidateQueries({ queryKey: ['undian-tanding'] })
  queryClient.invalidateQueries({ queryKey: ['undian-seni'] })
  queryClient.invalidateQueries({ queryKey: ['undian-bagan'] })
  queryClient.invalidateQueries({ queryKey: ['jadwal-tanding'] })
  queryClient.invalidateQueries({ queryKey: ['jadwal-seni'] })
}

export function useDrawMutation(tournamentId: number | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: DrawBody) =>
      apiWrite(UNDIAN_API_PATH, { method: 'POST', body, schema: drawResponseSchema, tournamentId }),
    onSuccess: () => invalidateDrawReads(queryClient),
    onError: () => invalidateDrawReads(queryClient),
  })
}

export function useLockDrawMutation(tournamentId: number | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string | number) =>
      apiWrite(undianApiCommand(id, 'lock'), {
        method: 'POST',
        tournamentId,
        schema: undianLockResponseSchema,
      }),
    onSuccess: () => invalidateDrawReads(queryClient),
    onError: () => invalidateDrawReads(queryClient),
  })
}

export function useExportDrawMutation(tournamentId: number | undefined) {
  return useMutation({
    mutationFn: (id: string | number) =>
      apiWrite(undianApiCommand(id, 'export'), {
        method: 'POST',
        tournamentId,
        schema: undianExportResponseSchema,
      }),
  })
}
