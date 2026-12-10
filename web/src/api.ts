import type { z } from 'zod'

/** Screen endpoint that backs the tournament-list screen. */
export const TOURNAMENTS_ENDPOINT = '/api/v2/screens/tournaments'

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
    details?: unknown
  }
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string | undefined
  readonly details: unknown

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

async function readError(response: Response): Promise<ApiError> {
  let body: ApiErrorBody = {}
  try {
    body = (await response.json()) as ApiErrorBody
  } catch {
    // Non-JSON error body: fall back to the status text.
  }

  const message = body.error?.message ?? `Permintaan gagal (HTTP ${response.status}).`
  return new ApiError(message, response.status, body.error?.code, body.error?.details)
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
    throw await readError(response)
  }

  const payload: unknown = await response.json()
  const parsed = schema.safeParse(payload)
  if (!parsed.success) {
    throw new ApiError('Respons API tidak sesuai kontrak.', response.status, 'invalid_response', parsed.error.issues)
  }

  return parsed.data
}
