/**
 * API error type and code → HTTP status mapping.
 *
 * Routing (`src/api/index.ts`) decides *which* error happened; this module owns
 * the mapping from the shared `ApiErrorCode` to an HTTP status and to the
 * `{ error: { code, message } }` envelope body. Any non-`ApiError` thrown by a
 * route is reported as a generic `INTERNAL` error so internal messages (and
 * stack traces) never reach the client.
 */
import type { ApiErrorBody, ApiErrorCode } from '../../shared/http'

/** Single source of truth for `ApiErrorCode` → HTTP status. */
export const API_ERROR_STATUS: Readonly<Record<ApiErrorCode, number>> = {
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  INTERNAL: 500,
}

/** A route failure with a stable API code. Thrown inside `handleApi`. */
export class ApiError extends Error {
  readonly code: ApiErrorCode
  readonly status: number

  constructor(code: ApiErrorCode, message: string, status: number = API_ERROR_STATUS[code]) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError
}

/** The `error` object of the envelope for an `ApiError`. */
export function toApiErrorBody(error: ApiError): ApiErrorBody {
  return { code: error.code, message: error.message }
}

/**
 * Normalise anything thrown by a route into an `ApiError`. Unknown failures
 * become a generic 500 whose message never contains the original error text.
 */
export function apiErrorFromUnknown(error: unknown): ApiError {
  if (isApiError(error)) return error
  return new ApiError('INTERNAL', 'Internal Server Error')
}
