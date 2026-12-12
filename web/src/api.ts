import type { z } from 'zod'

/**
 * CSRF bootstrap endpoint. Returns the raw token (`{ data: { token } }`) and,
 * on a first visit, sets the signed `csrf-secret` cookie the token belongs to.
 */
export const CSRF_ENDPOINT = '/api/v2/csrf'

/** Shape of the API error envelope returned by `/api/v2`. */
export interface ApiErrorBody {
  error?: {
    code?: string
    message?: string
    /** Zod issues from the read-path response validation. */
    details?: unknown
    /** Field-level server validation messages (`nama`, `id`, …). */
    fields?: Record<string, string[]>
  }
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string | undefined
  readonly details: unknown
  readonly fields: Record<string, string[]> | undefined

  constructor(
    message: string,
    status: number,
    code?: string,
    details?: unknown,
    fields?: Record<string, string[]>,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.fields = fields
  }
}

export async function readApiError(response: Response): Promise<ApiError> {
  let body: ApiErrorBody = {}
  try {
    body = (await response.json()) as ApiErrorBody
  } catch {
    // Non-JSON error body: fall back to the status text.
  }

  // A 404/HTML answer means the request never reached the Bun API (e.g. the SPA
  // is being served by `vite preview` without its proxy, or by a static server).
  // Say so instead of showing the generic failure, which sends people hunting
  // for a data bug that does not exist.
  if (response.status === 404 || !response.headers.get('content-type')?.includes('application/json')) {
    return new ApiError(
      `API /api/v2 tidak ditemukan. Jalankan/buka aplikasi lewat server Bun (default http://localhost:3333/tournament), bukan Vite preview atau static server.`,
      response.status,
      'api_unreachable',
    )
  }

  const message = body.error?.message ?? `Permintaan gagal (HTTP ${response.status}).`
  return new ApiError(
    message,
    response.status,
    body.error?.code,
    body.error?.details,
    body.error?.fields,
  )
}

/**
 * GET a screen endpoint and validate the JSON response against its zod schema.
 * Same-origin only: the SPA is served by the Bun app, so relative URLs hit the
 * server that also exposes `/api/v2`.
 */
export async function fetchScreen<T>(
  url: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      accept: 'application/json',
      ...init?.headers,
    },
  })

  if (!response.ok) {
    throw await readApiError(response)
  }

  const payload: unknown = await response.json()
  const parsed = schema.safeParse(payload)
  if (!parsed.success) {
    throw new ApiError('Respons API tidak sesuai kontrak.', response.status, 'invalid_response', parsed.error.issues)
  }

  return parsed.data
}
