import { Elysia } from 'elysia'
import { ApiError, errorResponse } from '../http/errors'
import { adminRoutes } from './admin'
import { drawRoutes } from './draw'
import { matchRoutes } from './match'
import { recapRoutes } from './recap'
import { scheduleRoutes } from './schedule'

function validationFields(error: unknown) {
  const issues = (error as { all?: { path?: unknown; message?: unknown }[] }).all
  if (!Array.isArray(issues) || issues.length === 0) return undefined
  const fields: Record<string, string[]> = {}
  for (const issue of issues) {
    const field = (typeof issue.path === 'string' ? issue.path : '').replace(/^\/+/, '').replace(/\./g, '/') || '_'
    ;(fields[field] ??= []).push(typeof issue.message === 'string' && issue.message ? issue.message : 'Nilai tidak valid.')
  }
  return fields
}

export function createApi() {
  return new Elysia({ prefix: '/api' })
    .onError(({ code, error, request }) => {
      if (error instanceof ApiError) return errorResponse(error.code, error.message, error.fields)
      if (code === 'VALIDATION') {
        if (error.type === 'response') {
          console.error('[api] response contract violation:', error.message)
          return errorResponse('INTERNAL', 'Internal Server Error')
        }
        return errorResponse('VALIDATION', 'Data permintaan tidak valid.', validationFields(error))
      }
      if (code === 'PARSE') return errorResponse('BAD_REQUEST', 'Body permintaan tidak valid.')
      if (code === 'NOT_FOUND') return errorResponse('NOT_FOUND', `API route not found: ${new URL(request.url).pathname}`)
      console.error('[api] unhandled error:', error)
      return errorResponse('INTERNAL', 'Internal Server Error')
    })
    .use(adminRoutes)
    .use(drawRoutes)
    .use(scheduleRoutes)
    .use(matchRoutes)
    .use(recapRoutes)
}

export type Api = ReturnType<typeof createApi>
