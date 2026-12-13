import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.APP_KEY ??= 'test-only-digisilat-bun-rewrite-0123456789abcdef'
process.env.NODE_ENV ??= 'test'
process.env.TZ ??= 'Asia/Jakarta'

const dir = mkdtempSync(join(tmpdir(), 'digisilat-e2e-runner-'))
process.env.DB_PATH = join(dir, 'unused.sqlite')
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
