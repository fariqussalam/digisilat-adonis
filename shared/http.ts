/**
 * Shared HTTP contract for the versioned JSON API (`/api/v2`).
 *
 * Both sides of the seam import this module: the Bun server (`src/api/**`) and
 * the React client (`web/src/**`). It therefore contains pure zod schemas and
 * plain `Response` helpers only — no database, router or auth imports.
 *
 * Wire format (docs/EVOLUTION_PLAN.md §4.4):
 *
 *   success: `{ "data": ... }`
 *   error:   `{ "error": { "code": "<stable code>", "message": "<human text>" } }`
 *
 * Unknown fields are rejected on purpose (`z.strictObject`): the DTO is the
 * contract, so an accidental extra column must fail loudly rather than leak.
 */
import { z } from 'zod'

/** Every JSON API response of the rewrite is UTF-8 JSON. */
export const JSON_CONTENT_TYPE = 'application/json; charset=utf-8'

/**
 * Stable, machine-readable error codes. HTTP status mapping lives in
 * `src/api/errors.ts` — this module stays framework-agnostic.
 */
export const apiErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'VALIDATION',
  'FORBIDDEN',
  'NOT_FOUND',
  'METHOD_NOT_ALLOWED',
  'CONFLICT',
  'INTERNAL',
])

export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>

/**
 * Field-level validation messages, keyed by request field (`nama`, `id`, …).
 * Optional everywhere: most failures are not tied to one field.
 */
export const apiErrorFieldsSchema = z.record(z.string(), z.array(z.string()))

export type ApiErrorFields = z.infer<typeof apiErrorFieldsSchema>

export const apiErrorBodySchema = z.strictObject({
  code: apiErrorCodeSchema,
  message: z.string().min(1),
  fields: apiErrorFieldsSchema.optional(),
})

export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>

export const apiErrorSchema = z.strictObject({
  error: apiErrorBodySchema,
})

export type ApiErrorEnvelope = z.infer<typeof apiErrorSchema>

/** `{ data: <schema> }` — the success envelope, parameterised per endpoint. */
export function apiResponseSchema<T extends z.ZodType>(data: T) {
  return z.strictObject({ data })
}

export interface ApiSuccessEnvelope<T> {
  data: T
}

/**
 * A JSON response with the API content type. `headers` is merged last so a
 * caller can add e.g. `Allow` on a 405 without losing the content type.
 */
export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': JSON_CONTENT_TYPE, ...headers },
  })
}

/** Success envelope: `{ "data": ... }`. */
export function apiSuccessResponse<T>(data: T, status = 200): Response {
  return jsonResponse({ data } satisfies ApiSuccessEnvelope<T>, status)
}

/** Error envelope: `{ "error": { "code", "message" } }`. */
export function apiErrorResponse(
  error: ApiErrorBody,
  status: number,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return jsonResponse({ error } satisfies ApiErrorEnvelope, status, headers)
}
