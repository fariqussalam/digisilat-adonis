/**
 * Draw mutations for the tournament in the URL: redraw, lock, export.
 *
 * Draw and lock invalidate the undian screens of this tournament and the
 * schedule screens. Export only writes a file and returns its name. Writes are
 * never retried automatically (React Query mutation default).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  drawResponseSchema,
  undianExportResponseSchema,
  undianLockResponseSchema,
  type DrawBody,
} from '@shared/undian'
import { apiWrite } from '../../lib/api-client'
import { apiBase, useTid } from '../../lib/tournament'

function drawCommandPath(tid: number, id: string | number, command: 'lock' | 'export'): string {
  return `${apiBase(tid)}/draws/${encodeURIComponent(String(id))}/${command}`
}

function useInvalidateDrawReads() {
  const tid = useTid()
  const queryClient = useQueryClient()
  return () => {
    queryClient.invalidateQueries({ queryKey: ['undian-tanding', tid] })
    queryClient.invalidateQueries({ queryKey: ['undian-seni', tid] })
    queryClient.invalidateQueries({ queryKey: ['undian-bagan', tid] })
    queryClient.invalidateQueries({ queryKey: ['jadwal-tanding'] })
    queryClient.invalidateQueries({ queryKey: ['jadwal-seni'] })
  }
}

export function useDrawMutation() {
  const tid = useTid()
  const invalidate = useInvalidateDrawReads()
  return useMutation({
    mutationFn: (body: DrawBody) =>
      apiWrite(`${apiBase(tid)}/draws`, { method: 'POST', body, schema: drawResponseSchema }),
    onSuccess: invalidate,
    onError: invalidate,
  })
}

export function useLockDrawMutation() {
  const tid = useTid()
  const invalidate = useInvalidateDrawReads()
  return useMutation({
    mutationFn: (id: string | number) =>
      apiWrite(drawCommandPath(tid, id, 'lock'), { method: 'POST', schema: undianLockResponseSchema }),
    onSuccess: invalidate,
    onError: invalidate,
  })
}

export function useExportDrawMutation() {
  const tid = useTid()
  return useMutation({
    mutationFn: (id: string | number) =>
      apiWrite(drawCommandPath(tid, id, 'export'), { method: 'POST', schema: undianExportResponseSchema }),
  })
}
