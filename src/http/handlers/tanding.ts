/**
 * `TandingController` HTTP port (P4) — live scoring screens, match lifecycle,
 * winner announcements and PDF export.
 *
 * Routes (`src/routes/manifest.ts`, `legacy/start/routes.js:117-122`):
 *
 * | method | path | handler |
 * |---|---|---|
 * | POST | `/pertandingan/jadwal/mulai-pertandingan` | {@link mulaiPertandingan} |
 * | GET | `/tanding/gelanggang/:nomor_gelanggang` | {@link gelanggang} |
 * | GET | `/tanding/gelanggang/:nomor_gelanggang/:halaman` | {@link halaman} |
 * | POST | `/tanding/pengumuman-pemenang` | {@link pengumumanPemenang} |
 * | POST | `/tanding/pengumuman-pemenang-baru` | {@link pengumumanPemenangBaru} |
 * | POST | `/pertandingan/export-pdf` | {@link exportToPdf} |
 *
 * The domain logic lives in `src/domain/tanding-live.ts`; this file only maps
 * the HTTP context onto it and keeps the legacy response contract
 * (`docs/audit/01-http-routes.md` §10.8/§13):
 *  - page renders keep the exact locals of `TandingController.gelanggang` and
 *    `.halaman` (`nomor_gelanggang`, uppercase `halaman` list, `pertandinganList`,
 *    `pertandinganAktif`, `pertandingan`, `tournament`, `request_params`,
 *    `current_url`),
 *  - `mulai-pertandingan` and `pengumuman-pemenang-baru` answer **302**,
 *  - `pengumuman-pemenang` answers `{"success":true}` JSON,
 *  - `export-pdf` answers `application/octet-stream` with no
 *    `Content-Disposition` (legacy let the browser display it inline).
 *
 * Deviations, all on error paths:
 *  - unknown/uppercase `:halaman` ⇒ 404 instead of legacy's arbitrary view-path
 *    500 (plan §6 #7);
 *  - no running match / no active tournament ⇒ 404 / 302 instead of a 500;
 *  - `pengumuman-pemenang-baru`'s `url` is limited to a same-origin path (open
 *    redirect fix, plan §6 #3) and `export-pdf`'s `printed_url` to a same-origin
 *    path or the app's own origin (SSRF fix, plan §6 #2). Neither changes the
 *    form the frozen UI submits: the templates post `{{current_url}}`
 *    (path only) and `{{current_url}}?for_printed=1`.
 *
 * The top-level {@link registerTandingRealtime} call is the P4 wiring: the server
 * auto-imports every file under `src/http/handlers/**` at boot, so the
 * Socket.IO services are attached without touching `src/app.ts` or
 * `src/realtime/**`.
 */
import { registerHandler } from '../registry'
import type { HandlerContext } from '../context'
import type { FormValue } from '../body'
import {
  TANDING_HALAMAN_NAMES,
  getTandingGelanggangPage,
  getTandingHalamanData,
  mulaiPertandingan as mulaiPertandinganDomain,
  pengumumanPemenang as pengumumanPemenangDomain,
  pengumumanPemenangBaru as pengumumanPemenangBaruDomain,
  registerTandingRealtime,
} from '../../domain/tanding-live'
import { renderPdf } from '../../exports/pdf'

// P4 realtime wiring: attach getTandingMatchData/inputSkor/hapusSkor/kontrolRonde.
registerTandingRealtime()

/* ------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* ------------------------------------------------------------------------- */

function scalar(value: FormValue | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

/** Active tournament id, or `null` (handlers must never dereference it). */
function activeTournamentId(ctx: HandlerContext): number | null {
  const raw = ctx.activeTournament?.['id']
  const id = typeof raw === 'number' ? raw : Number(raw)
  return Number.isInteger(id) ? id : null
}

function mergedScalar(ctx: HandlerContext, name: string): FormValue | undefined {
  return ctx.all()[name]
}

/**
 * Resolve `printed_url` to an absolute http(s) URL **on this app only**
 * (plan §6 #2 SSRF fix):
 *  - a `/…` path is resolved against the request origin (what the frozen dewan
 *    forms submit: `{{current_url}}?for_printed=1`),
 *  - an absolute URL is accepted only when its origin is the request origin,
 *  - anything else (file:, javascript:, another host, protocol-relative) → null.
 */
export function resolvePrintedUrl(raw: FormValue | undefined, requestOrigin: string): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '') return null

  let origin: URL
  try {
    origin = new URL(requestOrigin)
  } catch {
    return null
  }

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\') || /[\\\u0000-\u001f]/.test(trimmed)) {
      return null
    }
    try {
      return new URL(trimmed, origin).toString()
    } catch {
      return null
    }
  }

  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.origin === origin.origin ? parsed.toString() : null
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------------- */
/* Live screens                                                               */
/* ------------------------------------------------------------------------- */

/** `TandingController.gelanggang` (`:48-63`) — `/tanding/gelanggang/:n`. */
registerHandler('TandingController.gelanggang', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')

  const nomorGelanggang = ctx.params.nomor_gelanggang ?? ''
  const page = getTandingGelanggangPage(nomorGelanggang, tournamentId)
  return ctx.render('tanding.admin', {
    nomor_gelanggang: page.nomor_gelanggang,
    halaman: page.halaman,
    pertandinganList: page.pertandinganList,
    pertandinganAktif: page.pertandinganAktif,
  })
})

/**
 * `TandingController.halaman` (`:65-78`) — `/tanding/gelanggang/:n/:halaman`.
 *
 * The screen name is whitelisted (`dewan|display|juri|timer`); legacy
 * interpolated the raw parameter into the view path (audit 01 §14.9). A missing
 * running match is a 404 instead of the legacy template null-dereference 500
 * (plan §6 #7).
 */
registerHandler('TandingController.halaman', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')

  const halaman = (ctx.params.halaman ?? '').trim().toLowerCase()
  if (!TANDING_HALAMAN_NAMES.has(halaman)) return ctx.notFound()

  const nomorGelanggang = ctx.params.nomor_gelanggang ?? ''
  const pertandingan = getTandingHalamanData(nomorGelanggang, tournamentId)
  if (!pertandingan) return ctx.notFound()

  return ctx.render(`tanding.${halaman}`, {
    nomor_gelanggang: nomorGelanggang,
    pertandingan,
    tournament: ctx.activeTournament,
    request_params: ctx.query,
    // Legacy `request.url()` (path + query). The dewan PDF form appends
    // `?for_printed=1` to it; the PDF route resolves the path against its own
    // origin, so no absolute URL ever reaches the renderer.
    current_url: ctx.url,
  })
})

/* ------------------------------------------------------------------------- */
/* Match lifecycle                                                            */
/* ------------------------------------------------------------------------- */

/**
 * `TandingController.mulaiPertandingan` (`:17-46`) — 302 back to the schedule
 * (`/pertandingan/jadwal/tanding`), exactly like `response.route(...)`.
 */
registerHandler('TandingController.mulaiPertandingan', async (ctx) => {
  const fields = ctx.only(['id', 'nomor_gelanggang', 'status'])
  mulaiPertandinganDomain(
    Number(scalar(fields.id)),
    scalar(fields.nomor_gelanggang),
    scalar(fields.status),
  )
  return ctx.route('JadwalTandingController.jadwalTanding')
})

/* ------------------------------------------------------------------------- */
/* Winner announcements                                                       */
/* ------------------------------------------------------------------------- */

/** `TandingController.pengumumanPemenang` (`:80-101`) — legacy JSON API. */
registerHandler('TandingController.pengumumanPemenang', async (ctx) => {
  const result = pengumumanPemenangDomain({
    pertandingan_id: mergedScalar(ctx, 'pertandingan_id'),
    sudut: mergedScalar(ctx, 'sudut'),
    alasan: mergedScalar(ctx, 'alasan'),
    skor_merah: mergedScalar(ctx, 'skor_merah'),
    skor_biru: mergedScalar(ctx, 'skor_biru'),
  })
  if (!result.ok) return ctx.json({ success: false, error: result.error }, result.status)
  return ctx.json({ success: true })
})

/**
 * `TandingController.pengumumanPemenangBaru` (`:103-151`) — the dewan form.
 * 302 to the posted `url`, but only when it is a same-origin path, else `/`
 * (open-redirect fix, plan §6 #3). Legacy `findOrFail` miss is a 404.
 */
registerHandler('TandingController.pengumumanPemenangBaru', async (ctx) => {
  const values = ctx.all()
  const result = pengumumanPemenangBaruDomain({
    pertandingan_id: values.pertandingan_id,
    sudut: values.sudut,
    alasan_kemenangan: values.alasan_kemenangan,
    poin_merah: values.poin_merah,
    poin_biru: values.poin_biru,
    url: values.url,
    values,
  })
  if (!result.ok) return ctx.json({ success: false, error: result.error }, result.status)
  return ctx.redirect(result.redirect)
})

/* ------------------------------------------------------------------------- */
/* PDF export                                                                 */
/* ------------------------------------------------------------------------- */

/**
 * `TandingController.exportToPdf` (`:153-163`).
 *
 * Rendering contract (viewport 1645x868, `networkidle2`, landscape Letter,
 * scale 0.6) lives in `src/exports/pdf.ts`. The response keeps the legacy
 * `application/octet-stream` content type and **no** `Content-Disposition`, so
 * the browser shows the PDF inline exactly like before. The only change is the
 * SSRF guard on `printed_url` (plan §6 #2).
 */
registerHandler('TandingController.exportToPdf', async (ctx) => {
  const origin = new URL(ctx.request.url).origin
  // Legacy `request.only(['printed_url'])` reads the merged query+body (the form
  // posts it in the body); Adonis 4.1 `request.only` semantics (audit 01 §14.30).
  const printedUrl = resolvePrintedUrl(mergedScalar(ctx, 'printed_url'), origin)
  if (printedUrl === null) {
    return ctx.text('Bad Request: printed_url must be a same-origin path', 400)
  }

  const pdf = await renderPdf(printedUrl)
  return new Response(new Uint8Array(pdf), {
    status: 200,
    headers: { 'content-type': 'application/octet-stream' },
  })
})
