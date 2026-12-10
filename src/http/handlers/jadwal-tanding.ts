/**
 * `JadwalTandingController` HTTP port (P3).
 *
 * Every route keeps the legacy URL/method/redirect contract
 * (`legacy/app/Controllers/Http/JadwalTandingController.js`,
 * `docs/audit/01-http-routes.md` §13). The heavy lifting lives in
 * `src/domain/jadwal-tanding.ts` (see its header for the P4-facing exports) and
 * `src/domain/bracket.ts` (transactional generation).
 *
 * Deliberate deviations, all documented in the domain modules:
 * - `generate-jadwal` guard redirects to the jadwal page instead of legacy's
 *   broken `response.route('/')` (plan §8.2.9);
 * - unknown ids answer 404 instead of a null-dereference 500;
 * - `rekap-medali` keeps the legacy 500 for the seeded invalid cross-tournament
 *   kontingen (fixture is a known-error status-only capture) but the recap
 *   itself is correct for valid data;
 * - `rekap-medali-seni` answers the documented 501 (plan §6 #6): the views are
 *   frozen and legacy had no seni medal recap view at all.
 */
import type { HandlerContext } from '../context'
import { registerHandler } from '../registry'
import type { FormValue } from '../body'
import {
  buildCetakJadwalGelanggang,
  buildCetakSemuaJadwal,
  getBracketInfo,
  getJadwalTandingPage,
  getNilai,
  resetGelanggang,
  ScheduleError,
  updateGelanggang,
  updatePartai,
} from '../../domain/jadwal-tanding'
import { collectBracketUndians, generateJadwalForTournament } from '../../domain/bracket'
import { getKelasList, getRekapJuara, getRekapMedali } from '../../domain/rekap'

function scalar(value: FormValue | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

function tournamentId(ctx: HandlerContext): number | null {
  const row = ctx.activeTournament
  if (!row) return null
  const id = Number(row.id)
  return Number.isFinite(id) ? id : null
}

registerHandler('JadwalTandingController.generateJadwal', async (ctx) => {
  const active = ctx.activeTournament
  const activeId = tournamentId(ctx)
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

registerHandler('JadwalTandingController.jadwalTanding', async (ctx) => {
  const active = ctx.activeTournament
  if (!active) return ctx.redirect('/tournament')
  const locals = getJadwalTandingPage(active, { kelas: scalar(ctx.query.kelas) })
  return ctx.render('jadwal.tanding', locals as unknown as Record<string, unknown>)
})

registerHandler('JadwalTandingController.updateGelanggang', async (ctx) => {
  const activeId = tournamentId(ctx)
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
  const activeId = tournamentId(ctx)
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

registerHandler('JadwalTandingController.rekapJuara', async (ctx) => {
  const active = ctx.activeTournament
  const activeId = tournamentId(ctx)
  if (!active || activeId === null) return ctx.redirect('/tournament')

  const kelasList = getKelasList(activeId)
  const juaraList = kelasList.map((kelasId) => {
    const rekapJuara = getRekapJuara(kelasId, activeId)
    return { kelas: rekapJuara.kelas, rekapJuara }
  })

  return ctx.render('rekap.rekap-juara', {
    kelasList,
    tournament_id: activeId,
    tournament: active,
    // Legacy's `_.sortBy(juaraList, m => { m.kelas.nama })` never sorted
    // (undefined comparator); insertion order is the rendered order.
    juaraList,
  })
})

registerHandler('JadwalTandingController.rekapMedali', async (ctx) => {
  const active = ctx.activeTournament
  const activeId = tournamentId(ctx)
  if (!active || activeId === null) return ctx.redirect('/tournament')

  // Kept throwing for the seeded cross-tournament kontingen: the captured
  // fixture records the legacy 500 as a known error (see domain/rekap.ts).
  const rekapMedali = getRekapMedali(activeId)
  return ctx.render('rekap.rekap-medali', { tournament: active, rekapMedali })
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
  const activeId = tournamentId(ctx)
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
  const activeId = tournamentId(ctx)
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
