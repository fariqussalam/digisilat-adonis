import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

// The Bun server owns the API and the legacy assets. In dev, Vite proxies those
// two prefixes to the running server (PORT=3333 in .env) so the SPA can talk to
// the same origin it will use in production.
const LEGACY_ORIGIN = process.env.DIGISILAT_ORIGIN ?? 'http://localhost:3333'

export default defineConfig({
  // The server will serve the built SPA under /app/.
  base: '/app/',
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
    proxy: {
      '/api': { target: LEGACY_ORIGIN, changeOrigin: false },
      '/css': { target: LEGACY_ORIGIN, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
  },
})
