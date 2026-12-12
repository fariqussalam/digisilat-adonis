/** recap surface. One line per route; the work happens in `src/handlers/*_handler.ts`. */
import { Elysia } from 'elysia'
import { resolveTournament } from './context'

export const recapRoutes = new Elysia({ name: 'routes.recap' })
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament),
  )
