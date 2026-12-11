/**
 * `JadwalTandingController` HTTP port (P3).
 *
 * The schedule/recap pages are React screens; only the mutations, JSON actions
 * and DOCX print endpoints are registered here. Every mounted route keeps the
 * legacy URL/method/redirect contract
 * (`legacy/app/Controllers/Http/JadwalTandingController.js`,
 * `docs/audit/01-http-routes.md` §13). The heavy lifting lives in
 * `src/domain/jadwal-tanding.ts` (see its header for the P4-facing exports) and
 * `src/domain/bracket.ts` (transactional generation).
 *
 * Deliberate deviations, all documented in the domain modules:
 * - `generate-jadwal` guard redirects to the jadwal page instead of legacy's
 *   broken `response.route('/')` (plan §8.2.9);
 * - unknown ids answer 404 instead of a null-dereference 500;
 * - the legacy POST recap routes redirect to the React recap pages (they used
 *   to re-render the same page, which the SPA now owns);
 * - `rekap-medali-seni` answers the documented 501 (plan §6 #6) from the API
 *   screen loader; the legacy view never existed.
 */
import { registerHandler } from '../registry'
import { activeTournamentId, scalar } from '../handler-helpers'
import {
  buildCetakJadwalGelanggang,
  buildCetakSemuaJadwal,
  getBracketInfo,
  getNilai,
  resetGelanggang,
  ScheduleError,
  updateGelanggang,
  updatePartai,
} from '../../domain/jadwal-tanding'
import { collectBracketUndians, generateJadwalForTournament } from '../../domain/bracket'

registerHandler('JadwalTandingController.generateJadwal', async (ctx) => {
  const active = ctx.activeTournament
  const activeId = activeTournamentId(ctx)
  if (!active || activeId === null) return ctx.redirect('/tournament')

  // Legacy redirects `response.route('/')` here (a path where a route *name* was
  // expected); plan §8.2.9 fixes it to the schedule page.
  if (active.jadwal_generated) {
    return ctx.route('JadwalTandingController.jadwalTanding')
  }

  try {
    const undians = collectBracketUndians(activeId)
    generateJadwalForTournament(undians, { id: activeId })
  } catch (error) {
    // Legacy wrapped the whole loop in try/catch -> TournamentController.index.
    console.error('[jadwal-tanding] generation failed:', error)
    return ctx.route('TournamentController.index')
  }
  return ctx.route('JadwalTandingController.jadwalTanding')
})

registerHandler('JadwalTandingController.updateGelanggang', async (ctx) => {
  const activeId = activeTournamentId(ctx)
  if (activeId === null) return ctx.redirect('/tournament')
  updateGelanggang(activeId, scalar(ctx.only(['jumlah_gelanggang']).jumlah_gelanggang))
  return ctx.route('JadwalTandingController.jadwalTanding')
})

registerHandler('JadwalTandingController.updatePartai', async (ctx) => {
  if (!ctx.activeTournament) return ctx.redirect('/tournament')
  const params = ctx.only(['id', 'nomor_gelanggang', 'nomor_partai'])
  const updated = updatePartai({
    id: scalar(params.id),
    nomor_gelanggang: scalar(params.nomor_gelanggang),
    nomor_partai: scalar(params.nomor_partai),
  })
  if (!updated) return ctx.notFound()
  return ctx.route('JadwalTandingController.jadwalTanding')
})

registerHandler('JadwalTandingController.resetGelanggang', async (ctx) => {
  const activeId = activeTournamentId(ctx)
  if (activeId === null) return ctx.redirect('/tournament')
  resetGelanggang(activeId)
  return ctx.route('JadwalTandingController.jadwalTanding')
})

registerHandler('JadwalTandingController.bracketInfo', async (ctx) => {
  const kelas = scalar(ctx.only(['kelas']).kelas)
  const kelasId = kelas === null ? NaN : Number(kelas)
  if (!Number.isFinite(kelasId)) return ctx.json({ error: 'kelas is required' }, 400)
  try {
    return ctx.json(getBracketInfo(kelasId))
  } catch (error) {
    if (error instanceof ScheduleError && error.code === 'NOT_FOUND') {
      return ctx.json({ error: 'not found' }, 404)
    }
    throw error
  }
})

/**
 * Legacy POST recap routes re-rendered the same recap page the GET route
 * served. That page is React now, so the form POST redirects to it; the SPA
 * loads the data from `/api/v2/screens/rekap-*`.
 */
registerHandler('JadwalTandingController.rekapJuara', async (ctx) => {
  if (!ctx.activeTournament) return ctx.redirect('/tournament')
  return ctx.redirect('/pertandingan/rekap-juara')
})

registerHandler('JadwalTandingController.rekapMedali', async (ctx) => {
  if (!ctx.activeTournament) return ctx.redirect('/tournament')
  return ctx.redirect('/pertandingan/rekap-medali')
})

registerHandler('JadwalTandingController.rekapSeni', async (ctx) => {
  if (!ctx.activeTournament) return ctx.redirect('/tournament')
  // Plan §6 #6: the seni medal recap view does not exist in the frozen views.
  return ctx.text('501 Not Implemented: rekap.rekap-medali-seni (plan §6 deviation 6)', 501)
})

registerHandler('JadwalTandingController.getNilai', async (ctx) => {
  const raw = ctx.all().pertandingan_id
  const id = scalar(raw)
  const pertandinganId = id === null ? NaN : Number(id)
  if (!Number.isFinite(pertandinganId)) return ctx.json({ error: 'pertandingan_id is required' }, 400)
  try {
    return ctx.json(getNilai(pertandinganId))
  } catch (error) {
    if (error instanceof ScheduleError && error.code === 'NOT_FOUND') {
      return ctx.json({ error: 'not found' }, 404)
    }
    throw error
  }
})

registerHandler('JadwalTandingController.cetakSemuaJadwal', async (ctx) => {
  const activeId = activeTournamentId(ctx)
  if (activeId === null) return ctx.redirect('/tournament')
  const result = await buildCetakSemuaJadwal(
    { kelas: scalar(ctx.query.kelas) },
    activeId,
  )
  return ctx.download(new Uint8Array(result.buffer), {
    filename: result.filename,
    fallbackContentType: 'application/octet-stream',
  })
})

registerHandler('JadwalTandingController.cetakJadwal', async (ctx) => {
  const activeId = activeTournamentId(ctx)
  if (activeId === null) return ctx.redirect('/tournament')
  const result = await buildCetakJadwalGelanggang(
    {
      kelas: scalar(ctx.query.kelas),
      nomor_gelanggang: scalar(ctx.query.nomor_gelanggang),
    },
    activeId,
  )
  return ctx.download(new Uint8Array(result.buffer), {
    filename: result.filename,
    fallbackContentType: 'application/octet-stream',
  })
})
