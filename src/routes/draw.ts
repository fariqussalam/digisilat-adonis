/** draw surface. One line per route; the work happens in `src/handlers/*_handler.ts`. */
import { Elysia } from 'elysia'
import { resolveTournament } from './context'

export const drawRoutes = new Elysia({ name: 'routes.draw' })
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament),
  )
