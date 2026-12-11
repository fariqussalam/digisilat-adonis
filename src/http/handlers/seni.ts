/**
 * Seni HTTP handlers (P5) — `SeniController` + `JadwalSeniController`
 * (`docs/audit/01-http-routes.md` §10.7/§10.9, audit 04).
 *
 * Registered under the exact legacy `Controller.action` route names, so
 * `ctx.route('Controller.action')` redirects keep resolving through the frozen
 * manifest. The live/admin seni pages are React screens; only the mutations and
 * the DOCX print endpoints are registered here. The heavy lifting lives in
 * `src/domain/jadwal-seni.ts` (scheduling/print) and `src/domain/seni-live.ts`
 * (scoring/publish); this module only maps the HTTP context (params/query/form)
 * onto those services and keeps the legacy redirect targets.
 *
 * Deviations that touch an error path only (plan §6 deviation 7):
 * - no active tournament ⇒ 302 `/tournament` instead of a 500;
 * - schedule/pool resets and generation are transactional (domain layer).
 *
 * The top-level `registerSeniRealtime()` call attaches the socket services: the
 * server auto-imports every file in `src/http/handlers/**` at boot, so no wiring
 * change to `src/app.ts` or `src/realtime/**` is needed.
 */
import { registerHandler } from '../registry'
import { activeTournamentIdInteger } from '../handler-helpers'
import type { HandlerContext } from '../context'
import type { FormValue } from '../body'
import {
  buildSeniPrintList,
  generateJadwalSeni,
  groupSeniPoolRows,
  mulaiPertandinganSeni,
  resetNomorPenampil,
  resetPool,
  updatePartaiSeni,
  updatePool,
} from '../../domain/jadwal-seni'
import { registerSeniRealtime } from '../../domain/seni-live'
import { broadcastMatchState } from '../../realtime/v2/broadcast'
import { renderDocx } from '../../exports/docx'
import { jadwalSeniAllPoolFilename, jadwalSeniPoolFilename } from '../../exports/filenames'

// Attach the live scoring/publish services to the realtime seam (P5).
registerSeniRealtime()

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
  const tournamentId = activeTournamentIdInteger(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')

  const result = generateJadwalSeni(tournamentId)
  if (result.status === 'already-generated') return ctx.redirect('/')
  if (result.status === 'error') {
    console.error('[seni] schedule generation failed:', result.error)
    return ctx.route('TournamentController.index')
  }
  return backToJadwalSeni(ctx)
})

registerHandler('JadwalSeniController.updatePool', async (ctx) => {
  const tournamentId = activeTournamentIdInteger(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')
  updatePool(tournamentId, ctx.body.jumlah_pool)
  return backToJadwalSeni(ctx)
})

registerHandler('JadwalSeniController.updatePartaiSeni', async (ctx) => {
  const tournamentId = activeTournamentIdInteger(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')
  updatePartaiSeni({
    id: onlyValue(ctx, 'id'),
    nomor_pool: onlyValue(ctx, 'nomor_pool'),
    nomor_penampil: onlyValue(ctx, 'nomor_penampil'),
  })
  return backToJadwalSeni(ctx)
})

registerHandler('JadwalSeniController.resetPool', async (ctx) => {
  const tournamentId = activeTournamentIdInteger(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')
  resetPool(tournamentId)
  return backToJadwalSeni(ctx)
})

registerHandler('JadwalSeniController.resetNomorPenampil', async (ctx) => {
  const tournamentId = activeTournamentIdInteger(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')
  resetNomorPenampil(tournamentId)
  return backToJadwalSeni(ctx)
})

registerHandler('JadwalSeniController.cetakJadwal', async (ctx) => {
  const tournamentId = activeTournamentIdInteger(ctx)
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

registerHandler('JadwalSeniController.cetakSemuaJadwal', async (ctx) => {
  const tournamentId = activeTournamentIdInteger(ctx)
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

registerHandler('SeniController.mulaiPertandingan', async (ctx) => {
  const tournamentId = activeTournamentIdInteger(ctx)
  if (tournamentId === null) return ctx.redirect('/tournament')

  const id = Number(onlyValue(ctx, 'id'))
  if (Number.isInteger(id)) {
    const applied = mulaiPertandinganSeni(
      {
        id,
        nomor_pool: onlyValue(ctx, 'nomor_pool'),
        status: onlyValue(ctx, 'status'),
      },
      tournamentId,
    )
    // Best-effort: seni start/stop are legacy HTTP POSTs, so `/live` screens
    // only learn about the new status through this broadcast (never fails the
    // request; no-op when the realtime engine is not mounted).
    if (applied) broadcastMatchState(id, 'seni')
  }
  return backToJadwalSeni(ctx)
})
