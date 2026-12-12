/**
 * API error type and code → HTTP status mapping.
 *
 * The legacy `/api/v2` matcher (`src/api/index.ts`) and the typed Elysia API
 * (`src/modules/`) share this module: which error happened is decided by the
 * route; this file owns the mapping from the shared `ApiErrorCode` to an HTTP
 * status and to the `{ error: { code, message, fields? } }` envelope body. Any
 * non-`ApiError` thrown by a route is reported as a generic `INTERNAL` error so
 * internal messages (and stack traces) never reach the client.
 */
import type { ApiErrorBody, ApiErrorCode, ApiErrorFields } from '../../shared/http'

/** Single source of truth for `ApiErrorCode` → HTTP status. */
export const API_ERROR_STATUS: Readonly<Record<ApiErrorCode, number>> = {
  BAD_REQUEST: 400,
  VALIDATION: 422,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  CONFLICT: 409,
  INTERNAL: 500,
}

/**
 * A route failure with a stable API code.
 *
 * `fields` is optional and only meaningful for `VALIDATION`; it lets a screen
 * put a message next to the offending input without parsing prose.
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode
  readonly status: number
  readonly fields: ApiErrorFields | undefined

  constructor(
    code: ApiErrorCode,
    message: string,
    status: number = API_ERROR_STATUS[code],
    fields?: ApiErrorFields,
  ) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.fields = fields
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError
}

/** The `error` object of the envelope for an `ApiError`. */
export function toApiErrorBody(error: ApiError): ApiErrorBody {
  return {
    code: error.code,
    message: error.message,
    ...(error.fields ? { fields: error.fields } : {}),
  }
}

/**
 * Normalise anything thrown by a route into an `ApiError`. Unknown failures
 * become a generic 500 whose message never contains the original error text.
 */
export function apiErrorFromUnknown(error: unknown): ApiError {
  if (isApiError(error)) return error
  return new ApiError('INTERNAL', 'Internal Server Error')
}
