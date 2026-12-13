import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')

function required(name: string): string {
  const value = process.env[name]
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. ` +
        `Copy .env.example to .env and set ${name}.`,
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

  timezone: 'Asia/Jakarta',

  limits: {
    bodyMaxBytes: 20 * 1024 * 1024,
  },

  scoring: {
    tandingRounds: 3,
    judges: 5,
    seniJurors: 5,
  },

  paths: {
    root,
    dbFile: resolve(root, process.env.DB_PATH ?? join('data', 'native.sqlite')),
  },

} as const
