/**
 * Test-only environment for the browser runner and its workers, mirroring
 * tests/setup.ts: a throwaway APP_KEY and private DB/upload/export paths, so
 * importing app modules can never touch data/digisilat.sqlite. Each test's
 * server gets its own paths from tests/support/server.ts.
 * Import this before any app module.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.APP_KEY ??= 'test-only-digisilat-bun-rewrite-0123456789abcdef'
process.env.NODE_ENV ??= 'test'
process.env.TZ ??= 'Asia/Jakarta'

const dir = mkdtempSync(join(tmpdir(), 'digisilat-e2e-runner-'))
process.env.DB_PATH = join(dir, 'unused.sqlite')
process.env.UPLOADS_DIR = join(dir, 'uploads')
process.env.EXPORTED_DIR = join(dir, 'exported')
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
