'use strict'
/*
 * capture-routes.js - download the legacy app's rendered GET pages and store
 * them as stable golden fixtures.
 *
 * Run inside the harness container (the app is on 127.0.0.1:3333 there):
 *   node /harness/capture-routes.js /out
 *
 * Output per route:
 *   /out/http/<slug>/body.html   normalised HTML (CSRF tokens masked)
 *   /out/http/<slug>/meta.json   status, selected headers, sha256, bytes
 *   /out/http/_index.json        summary, sorted by slug
 *
 * Normalisation: Adonis shield issues a fresh CSRF token per request, which is
 * the only per-request varying part of these pages (verified by diffing two
 * consecutive captures). Tokens are replaced with __CSRF_TOKEN__ so fixtures
 * are byte-stable across runs. No timestamps are emitted by these views.
 */
const http = require('http')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const OUT_ROOT = process.argv[2] || '/out'
const MANIFEST = process.env.LEGACY_ROUTES || '/harness/routes.txt'
const HOST = process.env.LEGACY_CAPTURE_HOST || '127.0.0.1'
const PORT = Number(process.env.LEGACY_CAPTURE_PORT || 3333)

// Stable subset of response headers worth pinning for the rewrite.
const HEADER_ALLOWLIST = [
  'content-type',
  'cache-control',
  'x-frame-options',
  'x-xss-protection',
  'x-content-type-options',
  'referrer-policy',
  'vary'
]

function readManifest () {
  return fs.readFileSync(MANIFEST, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const parts = line.split(/\s+/)
      if (parts.length < 2) throw new Error('bad manifest line: ' + line)
      return { slug: parts[0], url: parts[1], required: (parts[2] || 'optional') === 'required' }
    })
}

function normaliseHtml (html) {
  return html
    .replace(/data-csrf="[^"]*"/g, 'data-csrf="__CSRF_TOKEN__"')
    .replace(/(name="_csrf" value=")[^"]*"/g, '$1__CSRF_TOKEN__"')
    .replace(/(name="csrf" value=")[^"]*"/g, '$1__CSRF_TOKEN__"')
    .replace(/(name="csrf-token" content=")[^"]*"/g, '$1__CSRF_TOKEN__"')
}

function pickHeaders (headers) {
  const picked = {}
  for (const key of HEADER_ALLOWLIST) {
    if (headers[key] !== undefined) picked[key] = headers[key]
  }
  return picked
}

function get (requestPath) {
  return new Promise((resolve, reject) => {
    const started = process.hrtime.bigint()
    const req = http.request(
      {
        host: HOST,
        port: PORT,
        path: requestPath,
        method: 'GET',
        headers: {
          accept: 'text/html,application/xhtml+xml',
          'user-agent': 'DigiSilatLegacyHarness/1.0'
        }
      },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
            elapsedMs: Math.round(elapsedMs)
          })
        })
      }
    )
    req.setTimeout(15000, () => req.destroy(new Error('request timeout for ' + requestPath)))
    req.on('error', reject)
    req.end()
  })
}

function sha256 (text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

async function main () {
  const routes = readManifest()
  const httpDir = path.join(OUT_ROOT, 'http')
  fs.rmSync(httpDir, { recursive: true, force: true })
  fs.mkdirSync(httpDir, { recursive: true })

  const summary = []
  const failures = []

  for (const route of routes) {
    process.stdout.write('[capture-routes] ' + route.url + ' ... ')
    let res
    try {
      res = await get(route.url)
    } catch (error) {
      console.log('ERROR ' + error.message)
      failures.push({ slug: route.slug, url: route.url, error: error.message, required: route.required })
      continue
    }

    const dir = path.join(httpDir, route.slug)
    fs.mkdirSync(dir, { recursive: true })

    const contentType = String(res.headers['content-type'] || '')
    const isHtml = /^text\/html/i.test(contentType)

    if (res.status !== 200) {
      /*
       * Adonis renders a full debug error page (stack trace + absolute paths)
       * on 5xx. That page is large, path-dependent and not a UI contract, so
       * only the status/headers are recorded for non-200 responses.
       */
      const meta = {
        path: route.url,
        status: res.status,
        kind: 'error',
        headers: pickHeaders(res.headers),
        body_captured: false,
        note: 'non-200 response: debug error page intentionally not captured'
      }
      fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
      console.log(res.status + ' (body not captured)')
      summary.push({ slug: route.slug, path: route.url, status: res.status, kind: 'error', bytes: null, sha256: null })
      if (route.required) {
        failures.push({ slug: route.slug, url: route.url, status: res.status, required: true })
      }
      continue
    }

    if (!isHtml) {
      /*
       * Some routes are file exports, not pages: e.g.
       * /pertandingan/cetak-jadwal-tanding/all streams a DOCX
       * (application/octet-stream) built by easy-template-x. The zip contains
       * creation timestamps, so the bytes are not stable; record only the
       * status/headers and do not pretend it is HTML.
       */
      const meta = {
        path: route.url,
        status: res.status,
        kind: 'non-html',
        headers: pickHeaders(res.headers),
        body_captured: false,
        note: 'non-HTML response (file export), binary body intentionally not captured'
      }
      fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
      console.log(res.status + ' ' + contentType + ' (non-HTML, body not captured)')
      summary.push({ slug: route.slug, path: route.url, status: res.status, kind: 'non-html', bytes: null, sha256: null })
      continue
    }

    const body = normaliseHtml(res.body)
    fs.writeFileSync(path.join(dir, 'body.html'), body)
    fs.writeFileSync(
      path.join(dir, 'meta.json'),
      JSON.stringify(
        {
          path: route.url,
          status: res.status,
          kind: 'html',
          headers: pickHeaders(res.headers),
          body_captured: true,
          bytes: Buffer.byteLength(body),
          sha256: sha256(body)
        },
        null,
        2
      ) + '\n'
    )

    console.log(res.status + ' ' + Buffer.byteLength(body) + 'B')
    summary.push({
      slug: route.slug,
      path: route.url,
      status: res.status,
      kind: 'html',
      bytes: Buffer.byteLength(body),
      sha256: sha256(body)
    })
  }

  summary.sort((a, b) => a.slug.localeCompare(b.slug))
  fs.writeFileSync(path.join(httpDir, '_index.json'), JSON.stringify(summary, null, 2) + '\n')

  if (failures.length) {
    console.error('[capture-routes] FAILURES: ' + JSON.stringify(failures, null, 2))
    process.exit(1)
  }
  console.log('[capture-routes] captured ' + summary.length + ' routes -> ' + httpDir)
}

main().catch((error) => {
  console.error('[capture-routes] fatal:', error)
  process.exit(1)
})
