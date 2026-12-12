/**
 * Test support: start the real `src/native.ts` on a disposable imported seed.
 *
 * `config.ts` resolves `DB_PATH` once per process, so in-process tests (which
 * share Bun's module registry) cannot switch databases safely. Spawning the
 * server with `DB_PATH` in its environment is the only isolation that cannot
 * touch `data/digisilat.sqlite`.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { importSeedIntoTemp } from '../db/helpers'

export const REPO_ROOT = join(import.meta.dir, '..', '..')
export const TEST_APP_KEY = 'test-only-digisilat-bun-rewrite-0123456789abcdef'

export interface TempDatabase {
  readonly dir: string
  readonly dbFile: string
  close(): void
}

/** Import the golden seed into a fresh temp directory. */
export function createTempDatabase(prefix = 'digisilat-test-'): TempDatabase {
  return importSeedIntoTemp()
}

/** Boot migrations create tables on first start. */
export function createEmptyDatabase(prefix = 'digisilat-empty-'): TempDatabase {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  const dbFile = join(dir, 'digisilat.sqlite')
  return {
    dir,
    dbFile,
    close() {
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export interface RunningApp {
  readonly baseUrl: string
  stop(): Promise<void>
}

/** Boot the real app on a random port against `dbFile`. */
export async function startAppServer(dbFile: string, entry: 'src/native.ts' = 'src/native.ts'): Promise<RunningApp> {
  let lastError: unknown = null

  for (let attempt = 0; attempt < 3; attempt++) {
    const port = 20000 + Math.floor(Math.random() * 20000)
    const baseUrl = `http://127.0.0.1:${port}`
    const child = Bun.spawn(['bun', entry], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        DB_PATH: dbFile,
        HOST: '127.0.0.1',
        UPLOADS_DIR: join(dirname(dbFile), 'uploads'),
        EXPORTED_DIR: join(dirname(dbFile), 'exported'),
        APP_KEY: TEST_APP_KEY,
        NODE_ENV: 'test',
        TZ: 'Asia/Jakarta',
      },
      stdout: 'ignore',
      stderr: 'ignore',
    })

    let exited = false
    void child.exited.then(() => {
      exited = true
    })

    for (let poll = 0; poll < 120; poll++) {
      if (exited) break
      try {
        const response = await fetch(`${baseUrl}/api/tournaments`)
        if (response.status === 200) {
          return {
            baseUrl,
            async stop() {
              child.kill()
              await child.exited
            },
          }
        }
      } catch {
        // not listening yet
      }
      await Bun.sleep(100)
    }

    child.kill()
    await child.exited
    lastError = new Error(`server did not start on :${port}`)
  }

  throw lastError ?? new Error('could not start the test server')
}
