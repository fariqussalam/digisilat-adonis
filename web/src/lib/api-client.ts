/**
 * The typed JSON write path used by feature modules.
 *
 * One function covers JSON and multipart writes so every mutation gets the same
 * behaviour:
 *
 *   - parse the `{ data }` envelope and validate it with the shared zod schema,
 *   - turn `{ error: { code, message, fields } }` into the existing `ApiError`
 *     (same class the read path throws, so screens render one error type),
 */
import type { z } from 'zod'
import { ApiError, readApiError } from '../api'

export interface ApiWriteRequest<T> {
  readonly method: 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  /** Shared response schema; the payload must validate against it. */
  readonly schema: z.ZodType<T>
  /** JSON body (ignored when `form` is set). */
  readonly body?: unknown
  /** Multipart body (browser sets the boundary; do not set content-type). */
  readonly form?: FormData
  readonly tournamentId?: number
  readonly signal?: AbortSignal
}

export async function apiWrite<T>(url: string, request: ApiWriteRequest<T>): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' }

  if (request.tournamentId !== undefined) headers['x-tournament-id'] = String(request.tournamentId)

  let body: BodyInit | undefined
  if (request.form) {
    body = request.form
  } else if (request.body !== undefined) {
    headers['content-type'] = 'application/json'
    body = JSON.stringify(request.body)
  }

  const response = await fetch(url, {
    method: request.method,
    headers,
    body,
    signal: request.signal,
  })

  if (!response.ok) {
    throw await readApiError(response)
  }

  const payload: unknown = await response.json()
  const parsed = request.schema.safeParse(payload)
  if (!parsed.success) {
    throw new ApiError(
      'Respons API tidak sesuai kontrak.',
      response.status,
      'invalid_response',
      parsed.error.issues,
    )
  }
  return parsed.data
}
