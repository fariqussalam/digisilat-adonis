/**
 * Runtime configuration.
 *
 * Everything path-related is resolved from the repository root so the app can
 * be started from any working directory (Bun, Docker, tests). Values match the
 * legacy Adonis config where behaviour is observable (port 3333, cookie name,
 * body/file limits, Asia/Jakarta timestamps).
 */
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')

function required(name: string): string {
  const value = process.env[name]
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. ` +
        `Copy .env.example to .env and set ${name} (the legacy app used Adonis Env.getOrFail('APP_KEY')).`,
    )
  }
  return value
}

function int(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  host: process.env.HOST ?? '0.0.0.0',
  port: int('PORT', 3333),
  appKey: required('APP_KEY'),

  /** Timestamps are written as `YYYY-MM-DD HH:mm:ss` in this zone, exactly like legacy. */
  timezone: 'Asia/Jakarta',

  session: {
    maxAgeSeconds: 2 * 60 * 60,
    csrfCookieName: 'csrf-secret',
    csrfFieldName: '_csrf',
    csrfHeaderName: 'x-csrf-token',
  },

  limits: {
    bodyMaxBytes: 20 * 1024 * 1024,
    fileMaxBytes: 10 * 1024 * 1024,
  },

  /** Legacy scoring constants (audit 03 §1.2, audit 04 §3). */
  scoring: {
    tandingRounds: 3,
    judges: 5,
    seniJurors: 5,
  },

  paths: {
    root,
    public: join(root, 'public'),
    uploads: resolve(root, process.env.UPLOADS_DIR ?? 'public/uploads'),
    templates: join(root, 'templates'),
    exported: resolve(root, process.env.EXPORTED_DIR ?? 'exported'),
    data: join(root, 'data'),
    dbFile: resolve(root, process.env.DB_PATH ?? join('data', 'native.sqlite')),
    fixtures: join(root, 'legacy', 'fixtures'),
    seed: join(root, 'seed', 'digisilat.seed.sqlite'),
  },

  exports: {
    /** Chromium used for PDF export / screenshots; Playwright's cached build by default. */
    chromiumPath: process.env.CHROMIUM_PATH ?? '',
  },

  /** Optional HTTP Basic Auth gate (default off, parity with legacy). */
  basicAuth: process.env.APP_BASIC_AUTH ?? '',
} as const

export type Config = typeof config
