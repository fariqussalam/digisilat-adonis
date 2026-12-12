/** Shape of the API error envelope returned by `/api`. */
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
