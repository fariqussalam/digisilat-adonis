import { z } from 'zod'

export type ApiErrorCode = 'BAD_REQUEST' | 'VALIDATION' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'INTERNAL'

export function apiResponseSchema<T extends z.ZodType>(data: T) {
  return z.strictObject({ data })
}
