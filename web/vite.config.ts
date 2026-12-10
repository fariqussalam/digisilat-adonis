import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

// The Bun server owns the API and the legacy assets. In dev, Vite proxies those
// prefixes to the running server (PORT=3333 in .env) so the SPA can talk to
// the same origin it will use in production.
const LEGACY_ORIGIN = process.env.DIGISILAT_ORIGIN ?? 'http://localhost:3333'

// The Bun app owns `/api` and the legacy assets. Forward them in both dev and
// `vite preview`, otherwise the SPA's relative fetches hit Vite itself and get a
// 404 (the exact failure mode this config used to have for preview).
const proxy = {
  '/api': { target: LEGACY_ORIGIN, changeOrigin: false },
  '/css': { target: LEGACY_ORIGIN, changeOrigin: false },
  '/fonts': { target: LEGACY_ORIGIN, changeOrigin: false },
  '/img': { target: LEGACY_ORIGIN, changeOrigin: false },
}

export default defineConfig(({ command }) => ({
  // Build: emit absolute asset URLs under `/app/` (the Bun app serves them
  // there), while the SPA shell itself is served from legacy URLs such as
  // `/tournament` when `REACT_PAGES=tournament`. Dev: serve from `/`, so the
  // dev URL is simply `http://localhost:5173/tournament`.
  base: command === 'serve' ? '/' : '/app/',
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('../shared', import.meta.url)),
    },
  },
  server: {
    // `../shared` is outside web/, so allow the parent directory in dev.
    fs: {
      allow: [fileURLToPath(new URL('..', import.meta.url))],
    },
    proxy,
  },
  // `vite preview` does not inherit `server.proxy`; mirror it so a preview
  // build talks to the Bun server (still required to be running).
  preview: {
    port: 4173,
    proxy,
  },
  build: {
    outDir: 'dist',
  },
}))
