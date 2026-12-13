import { treaty } from '@elysiajs/eden'
import type { Api } from '../../../src/routes'
import { ApiError } from '../api'

export const api = treaty<Api>(typeof window === 'undefined' ? 'http://localhost' : window.location.origin).api

interface EdenResult<T> {
  data: T | null
  error: { status: unknown; value: unknown } | null
}

export async function unwrap<T>(request: Promise<EdenResult<T>>): Promise<T> {
  const { data, error } = await request
  if (error) {
    const status = typeof error.status === 'number' ? error.status : 0
    const body = error.value as { error?: { code?: string; message?: string; fields?: Record<string, string[]> } } | null
    throw new ApiError(
      body?.error?.message ?? `Permintaan gagal (HTTP ${status}).`,
      status,
      body?.error?.code,
      undefined,
      body?.error?.fields,
    )
  }
  return data as T
}
