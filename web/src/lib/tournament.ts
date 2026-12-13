import { useParams } from '@tanstack/react-router'

export function useTid(): number {
  const params = useParams({ strict: false }) as { tid?: string }
  return Number(params.tid)
}

export function apiBase(tid: number | string): string {
  return `/api/turnamen/${tid}`
}

export function pageBase(tid: number | string): string {
  return `/turnamen/${tid}`
}
