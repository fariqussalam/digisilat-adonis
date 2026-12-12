import { createLiveModule } from './live/routes'
import { Elysia } from 'elysia'
import { apiErrorResponse } from '../../shared/http'
import { isApiError } from './errors'
import type { Db } from '../db/client'
import {
  allowedMethodsForPath,
  apiErrorToResponse,
  validationFields,
  type RouteShape,
} from './http'
import { createDrawsModule } from './draws/routes'
import { createSchedulesModule } from './schedules/routes'
import { createRecapsModule } from './recaps/routes'
import { createParticipantsModule } from './participants/routes'
import { createTournamentsModule } from './tournaments/routes'
import { adminRoutes } from '../routes/admin'
import { drawRoutes } from '../routes/draw'
import { scheduleRoutes } from '../routes/schedule'
import { matchRoutes } from '../routes/match'
import { recapRoutes } from '../routes/recap'

export interface ApiModuleOptions {
  /** Injectable database for tests; defaults to the app-wide handle. */
  readonly database?: () => Db
  /** Injectable export directory for tests; defaults to `exported/`. */
  readonly exportedDir?: string
}

function jsonNotFound(pathname: string): Response {
  return apiErrorResponse(
    { code: 'NOT_FOUND', message: `API route not found: ${pathname}` },
    404,
  )
}

function jsonMethodNotAllowed(methods: readonly string[]): Response {
  return apiErrorResponse(
    { code: 'METHOD_NOT_ALLOWED', message: 'Method is not allowed for this API route.' },
    405,
    { allow: methods.join(', ') },
  )
}

function jsonBadRequest(message: string): Response {
  return apiErrorResponse({ code: 'BAD_REQUEST', message }, 400)
}

function jsonInternal(): Response {
  return apiErrorResponse({ code: 'INTERNAL', message: 'Internal Server Error' }, 500)
}

export function createApiModule(options: ApiModuleOptions = {}) {
  // Elysia attaches hooks to routes at registration time, so `onError` must be
  // declared before any route. The route table is assigned after composition;
  // the error handler reads it lazily (405 diagnostics only).
  let routes: readonly RouteShape[] = []

  const app = new Elysia({ prefix: '/api', name: 'digisilat.api' })
    .onError(({ code, error, request }) => {
      if (isApiError(error)) return apiErrorToResponse(error)

      if (code === 'VALIDATION') {
        // A response-contract violation is our bug, not the client's.
        if ((error as { type?: string }).type === 'response') {
          console.error('[api] response contract violation:', error.message)
          return jsonInternal()
        }
        const fields = validationFields(error)
        return apiErrorResponse(
          {
            code: 'VALIDATION',
            message: 'Data permintaan tidak valid.',
            ...(fields ? { fields } : {}),
          },
          422,
        )
      }

      if (code === 'PARSE') return jsonBadRequest('Body permintaan tidak valid.')
      if (code === 'INVALID_COOKIE_SIGNATURE') return jsonBadRequest('Cookie tidak valid.')

      if (code === 'NOT_FOUND') {
        const pathname = new URL(request.url).pathname
        const allowed = allowedMethodsForPath(routes, pathname)
        if (allowed.length > 0) return jsonMethodNotAllowed(allowed)
        return jsonNotFound(pathname)
      }

      console.error('[api] unhandled error:', error)
      return jsonInternal()
    })
    .use(createTournamentsModule(options))
    .use(createParticipantsModule(options))
    .use(createDrawsModule(options))
    .use(createSchedulesModule(options))
    .use(createRecapsModule(options))
    .use(createLiveModule(options))
    .use(adminRoutes)
    .use(drawRoutes)
    .use(scheduleRoutes)
    .use(matchRoutes)
    .use(recapRoutes)

  routes = app.routes
  return app
}
