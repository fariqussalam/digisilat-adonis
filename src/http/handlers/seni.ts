/**
 * Seni HTTP handlers (P5) — `SeniController` + `JadwalSeniController`
 * (`docs/audit/01-http-routes.md` §10.7/§10.9, audit 04).
 *
 * Registered under the exact legacy `Controller.action` route names, so the
 * frozen `route(...)` call sites in `resources/views/**` resolve unchanged. The
 * heavy lifting lives in `src/domain/jadwal-seni.ts` (scheduling/print) and
 * `src/domain/seni-live.ts` (scoring/publish); this module only maps the HTTP
 * context (params/query/form) onto those services and keeps the legacy redirect
 * targets.
 *
 * Deviations that touch an error path only (plan §6 deviation 7/9):
 * - no active tournament ⇒ 302 `/tournament` instead of a 500;
 * - unknown `:halaman` or a pool with no running/published match ⇒ 404 instead
 *   of a 500 / arbitrary view path;
 * - schedule/pool resets and generation are transactional (domain layer).
 *
 * The top-level `registerSeniRealtime()` call attaches the socket services: the
 * server auto-imports every file in `src/http/handlers/**` at boot, so no wiring
 * change to `src/app.ts` or `src/realtime/**` is needed.
 */
import { registerHandler } from '../registry'
import type { HandlerContext } from '../context'
import type { FormValue } from '../body'
import {
  SENI_HALAMAN_LIST,
  SENI_HALAMAN_NAMES,
  buildJadwalSeniLocals,
  buildSeniPrintList,
  generateJadwalSeni,
  getSeniPageData,
  getSeniPoolData,
  groupSeniPoolRows,
  mulaiPertandinganSeni,
  resetNomorPenampil,
  resetPool,
  updatePartaiSeni,
  updatePool,
} from '../../domain/jadwal-seni'
import { registerSeniRealtime } from '../../domain/seni-live'
import { renderDocx } from '../../exports/docx'
import { jadwalSeniAllPoolFilename, jadwalSeniPoolFilename } from '../../exports/filenames'

// Attach the live scoring/publish services to the realtime seam (P5).
registerSeniRealtime()

/** Active tournament id or null; handlers redirect rather than dereference null. */
function activeTournamentId(ctx: HandlerContext): number | null {
  const raw = ctx.activeTournament?.['id']
  const id = typeof raw === 'number' ? raw : Number(raw)
  return Number.isInteger(id) ? id : null
}

/** The jadwal/seni GET page is the redirect target of every seni mutation. */
function backToJadwalSeni(ctx: HandlerContext): Response {
  return ctx.route('JadwalSeniController.jadwalSeni')
}

function onlyValue(ctx: HandlerContext, name: string): FormValue | undefined {
  return ctx.only([name])[name]
}

/* ------------------------------------------------------------------------- */
/* JadwalSeniController                                                       */
/* ------------------------------------------------------------------------- */

registerHandler('JadwalSeniController.generateJadwalSeni', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')

  const result = generateJadwalSeni(tournamentId)
  if (result.status === 'already-generated') return ctx.redirect('/')
  if (result.status === 'error') {
    console.error('[seni] schedule generation failed:', result.error)
    return ctx.route('TournamentController.index')
  }
  return backToJadwalSeni(ctx)
})

registerHandler('JadwalSeniController.jadwalSeni', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')
  const locals = buildJadwalSeniLocals(tournamentId, ctx.get('kategori'))
  return ctx.render('jadwal.seni', locals as unknown as Record<string, unknown>)
})

registerHandler('JadwalSeniController.updatePool', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')
  updatePool(tournamentId, ctx.body.jumlah_pool)
  return backToJadwalSeni(ctx)
})

registerHandler('JadwalSeniController.updatePartaiSeni', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')
  updatePartaiSeni({
    id: onlyValue(ctx, 'id'),
    nomor_pool: onlyValue(ctx, 'nomor_pool'),
    nomor_penampil: onlyValue(ctx, 'nomor_penampil'),
  })
  return backToJadwalSeni(ctx)
})

registerHandler('JadwalSeniController.resetPool', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')
  resetPool(tournamentId)
  return backToJadwalSeni(ctx)
})

registerHandler('JadwalSeniController.resetNomorPenampil', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')
  resetNomorPenampil(tournamentId)
  return backToJadwalSeni(ctx)
})

registerHandler('JadwalSeniController.cetakJadwal', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')

  const nomorPool = ctx.params.nomor_pool ?? ''
  const pertandinganList = buildSeniPrintList(tournamentId, {
    kategori: ctx.get('kategori'),
    nomorPool,
  })
  // Legacy template quirk: the whole table sits inside `{#pool}`, so the
  // single-pool data shape renders the header only. Reproduced deliberately
  // (see the docblock of `src/exports/docx.ts`).
  const document = await renderDocx('template-pool-list.docx', { nomor_pool: nomorPool, pertandinganList })
  return ctx.download(new Uint8Array(document), {
    filename: jadwalSeniPoolFilename(nomorPool),
    fallbackContentType: 'application/octet-stream',
  })
})

registerHandler('JadwalSeniController.lihatJadwal', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')

  const nomorPool = ctx.params.nomor_pool ?? ''
  const pertandinganList = buildSeniPrintList(tournamentId, { nomorPool })
  return ctx.render('seni.jadwal', { nomor_pool: nomorPool, pertandinganList })
})

registerHandler('JadwalSeniController.cetakSemuaJadwal', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')

  const rows = buildSeniPrintList(tournamentId, {
    kategori: ctx.get('kategori'),
    nomorPool: 'not_null',
    includePool: true,
  })
  const document = await renderDocx('template-pool-list.docx', { pool: groupSeniPoolRows(rows) })
  return ctx.download(new Uint8Array(document), {
    filename: jadwalSeniAllPoolFilename(),
    fallbackContentType: 'application/octet-stream',
  })
})

/* ------------------------------------------------------------------------- */
/* SeniController                                                             */
/* ------------------------------------------------------------------------- */

registerHandler('SeniController.pool', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')

  const nomorPool = ctx.params.nomor_pool ?? ''
  const { pertandinganList, pertandinganAktif } = getSeniPoolData(nomorPool, tournamentId)
  return ctx.render('seni.admin', {
    nomor_pool: nomorPool,
    halaman: SENI_HALAMAN_LIST,
    pertandinganList,
    pertandinganAktif,
  })
})

registerHandler('SeniController.halaman', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')

  const halaman = (ctx.params.halaman ?? '').toLowerCase()
  if (!SENI_HALAMAN_NAMES.has(halaman)) return ctx.notFound()

  const nomorPool = ctx.params.nomor_pool ?? ''
  const page = getSeniPageData(nomorPool, tournamentId)
  if (!page) return ctx.notFound()

  return ctx.render(`seni.${page.tipe}.${halaman}`, {
    nomor_pool: nomorPool,
    pertandingan: page.pertandingan,
    tournament: ctx.activeTournament,
    request_params: ctx.query,
    // Legacy omitted `current_url`, which left the dewan pages' `printed_url`
    // hidden field empty and broke their PDF export (audit 01 §14.8). The value
    // is additive: no frozen template reads it except the hidden input.
    current_url: ctx.url,
  })
})

registerHandler('SeniController.mulaiPertandingan', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')

  const id = Number(onlyValue(ctx, 'id'))
  if (Number.isInteger(id)) {
    mulaiPertandinganSeni(
      {
        id,
        nomor_pool: onlyValue(ctx, 'nomor_pool'),
        status: onlyValue(ctx, 'status'),
      },
      tournamentId,
    )
  }
  return backToJadwalSeni(ctx)
})
