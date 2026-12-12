import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isReactOwnedPath, REACT_AREA_PATHS } from '../../src/http/react-manifest'
import { serveWebApp } from '../../src/web-serve'

describe('React navigation', () => {
  for (const path of Object.values(REACT_AREA_PATHS).flat()) {
    it(`serves ${path} on direct navigation and refresh`, async () => {
      const url = path.replace(/:\w+/g, '1')
      expect(isReactOwnedPath(url)).toBe(true)
      const response = await serveWebApp(new Request('http://localhost' + url))
      expect(response?.status).toBe(200)
      expect(response?.headers.get('content-type')).toContain('text/html')
    })
  }

  it('leaves downloads and API routes outside the SPA and rejects writes', async () => {
    for (const path of ['/api/csrf','/file/download','/pertandingan/cetak-jadwal/all-pool','/tournament/seed/1','/undian/lock']) {
      expect(await serveWebApp(new Request('http://localhost' + path))).toBeNull()
    }
    expect(await serveWebApp(new Request('http://localhost/tournament',{method:'POST'}))).toBeNull()
  })

  it('lists exactly the routes the React router declares', () => {
    const router = readFileSync(join(import.meta.dir, '..', '..', 'web', 'src', 'router.tsx'), 'utf8')
    const declared = [...router.matchAll(/\bpath: '([^']+)'/g)]
      .map((match) => match[1]!.replace(/\$(\w+)/g, ':$1'))
      .filter((path) => path !== '/app')
    const normalise = (paths: readonly string[]) => [...new Set(paths.map((path) => path.replace(/:\w+/g, ':')))].sort()
    expect(normalise(Object.values(REACT_AREA_PATHS).flat())).toEqual(normalise(declared))
  })
})
