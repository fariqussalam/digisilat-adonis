import type { ApiErrorCode } from '../../shared/http'

const STATUS: Record<ApiErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION: 422,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INTERNAL: 500,
}

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly fields?: Record<string, string[]>,
  ) {
    super(message)
  }

  get status() {
    return STATUS[this.code]
  }
}

export function errorResponse(code: ApiErrorCode, message: string, fields?: Record<string, string[]>): Response {
  return Response.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status: STATUS[code] })
}

export function validationError(field: string, message: string): ApiError {
  return new ApiError('VALIDATION', 'Data permintaan tidak valid.', { [field]: [message] })
}
