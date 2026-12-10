/**
 * drizzle-kit configuration.
 *
 * `bun run db:generate` writes SQL into `drizzle/`. The initial migration is
 * post-processed once to append `STRICT` to every table (see the note in
 * `src/db/schema.ts`); later regenerations keep the same schema.
 *
 * The database file itself is intentionally NOT read here: schema generation is
 * purely static, and runtime paths live in `src/config.ts`.
 */
import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
})
