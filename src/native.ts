import { config } from './config'
import { db, openDb } from './db/client'
import { runMigrations } from './db/migrate'
import { createRealtime } from './realtime'
import { createApi } from './routes'
import { buildStyles } from './static'
import webApp from '../web/index.html'

function secure(response: Response): Response {
  response.headers.set('X-Frame-Options', 'DENY')
  response.headers.set('X-Content-Type-Options', 'nosniff')
  return response
}

export async function startNative(options: { port?: number; hostname?: string; realtime?: boolean } = {}) {
  openDb()
  runMigrations(db())
  const styles = await buildStyles()
  const api = createApi()
  const realtime = options.realtime === false ? null : createRealtime()

  const server = Bun.serve({
    port: options.port ?? config.port,
    hostname: options.hostname ?? config.host,
    maxRequestBodySize: config.limits.bodyMaxBytes,
    // Hot reload stays off: Bun's HMR runtime breaks on a circular import inside TanStack Router.
    routes: { '/': webApp, '/turnamen': webApp, '/turnamen/*': webApp },
    development: config.env === 'development' ? { hmr: false } : false,
    ...(realtime ? { idleTimeout: realtime.handler.idleTimeout, websocket: realtime.handler.websocket } : {}),
    async fetch(request, bunServer) {
      const path = new URL(request.url).pathname
      if (path === '/socket.io' || path.startsWith('/socket.io/')) {
        if (!realtime) return new Response('Socket.IO is not available', { status: 501 })
        return realtime.handler.fetch(request, bunServer)
      }
      if (path === '/api' || path.startsWith('/api/')) return secure(await api.handle(request))
      const css = styles.get(path)
      if (css) return secure(new Response(css, { headers: { 'Content-Type': 'text/css' } }))
      return secure(new Response('Halaman tidak ditemukan.', { status: 404 }))
    },
    error(error) {
      console.error('[native] request failed', error)
      return secure(new Response('Terjadi kesalahan pada server.', { status: 500 }))
    },
  })

  let stopped = false
  return {
    server,
    realtime,
    async stop() {
      if (stopped) return
      stopped = true
      realtime?.shutdown()
      realtime?.io.close()
      await server.stop(true)
    },
  }
}

if (import.meta.main) {
  const started = await startNative()
  console.log(`DigiSilat listening on http://${started.server.hostname}:${started.server.port}`)
  process.on('SIGINT', () => void started.stop())
  process.on('SIGTERM', () => void started.stop())
}
