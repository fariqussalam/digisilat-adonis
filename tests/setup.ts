// Global test preload: deterministic env for every suite (see bunfig.toml).
process.env.APP_KEY ??= 'test-only-digisilat-bun-rewrite-0123456789abcdef'
process.env.NODE_ENV ??= 'test'
process.env.TZ ??= 'Asia/Jakarta'
// A test process always owns its database and output paths, even with .env loaded.
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'digisilat-tests-'))
process.env.DB_PATH = join(dir, 'test.sqlite')
process.env.UPLOADS_DIR = join(dir, 'uploads')
process.env.EXPORTED_DIR = join(dir, 'exported')
mkdirSync(process.env.UPLOADS_DIR)
for (const name of ['example.png', 'example photo.jpg']) writeFileSync(join(process.env.UPLOADS_DIR, name), 'test')
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
