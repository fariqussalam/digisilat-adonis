/** match surface. One line per route; the work happens in `src/handlers/*_handler.ts`. */
import { Elysia } from 'elysia'
import { resolveTournament } from './context'

export const matchRoutes = new Elysia({ name: 'routes.match' })
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament),
  )
