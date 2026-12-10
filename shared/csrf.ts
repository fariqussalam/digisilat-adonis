/**
 * CSRF bootstrap contract shared by `GET /api/v2/csrf` and the React SPA.
 *
 * The SPA needs the double-submit *secret* only: it echoes it in the `_csrf`
 * form field / `x-csrf-token` header for legacy POSTs. The signed cookie
 * (`<secret>.<HMAC>`) stays server-side; the HMAC never appears in the JSON
 * body. The schema is strict so an accidental extra field (e.g. the signature)
 * fails here instead of leaking to the client.
 */
import { z } from 'zod'
import { apiResponseSchema } from './http'

/** `{ token: "<raw double-submit secret>" }`. */
export const csrfTokenSchema = z.strictObject({
  token: z.string().min(1),
})

export type CsrfToken = z.infer<typeof csrfTokenSchema>

/** Full success envelope for `GET /api/v2/csrf`. */
export const csrfResponseSchema = apiResponseSchema(csrfTokenSchema)

export type CsrfResponse = z.infer<typeof csrfResponseSchema>
