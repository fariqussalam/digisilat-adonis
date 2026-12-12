import { useParams } from '@tanstack/react-router'

/** The tournament id from the `/turnamen/$tid/...` URL. */
export function useTid(): number {
  const params = useParams({ strict: false }) as { tid?: string }
  return Number(params.tid)
}

/** API base for one tournament: `/api/turnamen/5`. */
export function apiBase(tid: number | string): string {
  return `/api/turnamen/${tid}`
}

/** Page base for one tournament: `/turnamen/5`. */
export function pageBase(tid: number | string): string {
  return `/turnamen/${tid}`
}
