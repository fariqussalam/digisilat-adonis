/**
 * Draw mutations for the tournament in the URL: redraw, lock, export.
 *
 * Draw and lock invalidate the undian screens of this tournament and the
 * schedule screens. Export only writes a file and returns its name. Writes are
 * never retried automatically (React Query mutation default).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { DrawBody } from '@shared/undian'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'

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
    mutationFn: (body: DrawBody) => unwrap(api.turnamen({ tid }).draws.post(body)),
    onSuccess: invalidate,
    onError: invalidate,
  })
}

export function useLockDrawMutation() {
  const tid = useTid()
  const invalidate = useInvalidateDrawReads()
  return useMutation({
    mutationFn: (id: string | number) =>
      unwrap(api.turnamen({ tid }).draws({ id: encodeURIComponent(String(id)) }).lock.post()),
    onSuccess: invalidate,
    onError: invalidate,
  })
}

export function useExportDrawMutation() {
  const tid = useTid()
  return useMutation({
    mutationFn: (id: string | number) =>
      unwrap(api.turnamen({ tid }).draws({ id: encodeURIComponent(String(id)) }).export.post()),
  })
}
