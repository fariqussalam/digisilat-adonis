import { describe, expect, it } from 'bun:test'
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
    for (const path of ['/api/v2/csrf','/file/download','/pertandingan/cetak-jadwal/all-pool','/tournament/seed/1','/undian/lock']) {
      expect(await serveWebApp(new Request('http://localhost' + path))).toBeNull()
    }
    expect(await serveWebApp(new Request('http://localhost/tournament',{method:'POST'}))).toBeNull()
  })
})
