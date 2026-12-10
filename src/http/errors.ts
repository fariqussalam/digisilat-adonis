/**
 * HTTP errors that the request pipeline knows how to turn into responses.
 *
 * The legacy app had no exception handler: Adonis produced an HTML error page
 * for 403 (shield), 404 (route not found / `findOrFail`) and 500 (anything
 * uncaught). We keep the status codes and `text/html` shape, but drop stack
 * traces from the response (plan §6 deviation list; parity fixtures do not
 * cover error pages).
 */
export class HttpError extends Error {
  readonly status: number
  /** Extra detail that is safe to expose in the response body. */
  readonly detail?: string

  constructor(status: number, message: string, detail?: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.detail = detail
  }
}

/** 400 — malformed JSON / multipart payload (Adonis bodyparser parity). */
export function badRequest(message = 'Bad Request', detail?: string): HttpError {
  return new HttpError(400, message, detail)
}

/** 413 — request body larger than the legacy 20 MB body-parser limit. */
export function payloadTooLarge(message = 'Payload Too Large', detail?: string): HttpError {
  return new HttpError(413, message, detail)
}

/** 403 — CSRF or same-origin guard rejection. */
export function forbidden(message = 'Forbidden', detail?: string): HttpError {
  return new HttpError(403, message, detail)
}

/** 404 — unknown route or missing row. */
export function notFound(message = 'Not Found', detail?: string): HttpError {
  return new HttpError(404, message, detail)
}

export function isHttpError(value: unknown): value is HttpError {
  return value instanceof HttpError
}
