/**
 * Admin handler registry — Phase 2 (tournament / kategori / peserta / official).
 *
 * Every action is a 1:1 port of the legacy controllers (the frozen spec):
 *  - `legacy/app/Controllers/Http/TournamentController.js`
 *  - `legacy/app/Controllers/Http/KategoriController.js`
 *  - `legacy/app/Controllers/Http/PesertaController.js`
 * with the domain work in `src/domain/{tournament,kategori,peserta,uploads}.ts`.
 *
 * Contract kept verbatim: view names (`tournament.index`, `kategori.create_seni`,
 * `peserta.create-group-tanding.edge`, …), view locals and their field names,
 * form field names/quirks (`type` from the body vs the path), and **302**
 * redirects to the legacy targets (`/tournament`, `/kategori`,
 * `/peserta/tanding|seni|official`, `/peserta/create-group/:type`).
 *
 * Only the documented crash bugs are fixed (see `src/domain/peserta.ts`); a
 * missing active tournament answers the plan §6 deviation 7 behaviour —
 * redirect to `/tournament` — instead of the legacy 500.
 */
import type { HandlerContext } from '../context'
import { registerHandler } from '../registry'
import type { FormValue } from '../body'
import type { TournamentRow } from '../tournament'
import {
  activateTournament,
  createTournament,
  deleteTournamentAndData,
  deleteTournamentData,
  findTournamentById,
  getTournamentList,
  seedTournament,
  updateTournament,
} from '../../domain/tournament'
import {
  createKategori,
  createKategoriSeniRecord,
  deleteKategori,
  deleteKategoriSeniRecord,
  findKategoriSeniById,
  getKategoriList,
  getKategoriListByType,
  getKategoriSeniList,
  getKelasList,
  getKontingenList,
  manualUpdateKategoriSeni,
  updateKategori,
  updateKategoriSeniRecord,
} from '../../domain/kategori'
import {
  createPeserta,
  deletePeserta,
  findPeserta,
  getOfficialList,
  getPesilatSeniList,
  getPesilatTandingList,
  savePesertaGroup,
  savePesertaSeniGroup,
  pesertaTypeProps,
  updatePeserta,
} from '../../domain/peserta'
import { uploadImage } from '../../domain/uploads'

/* ------------------------------------------------------------------------- */
/* shared helpers                                                             */
/* ------------------------------------------------------------------------- */

/** `request.activeTournament.id`; `null` triggers the graceful redirect. */
function activeTournamentId(ctx: HandlerContext): number | null {
  const tournament = ctx.activeTournament as TournamentRow | null
  if (!tournament) return null
  const id = Number(tournament.id)
  return Number.isFinite(id) ? id : null
}

/**
 * Legacy controllers dereferenced `request.activeTournament.id` (a 500 when no
 * tournament was active). Plan §6 deviation 7 asks for a redirect instead; the
 * UI never reaches these pages without an active tournament.
 */
function requireTournament(ctx: HandlerContext, id: number | null): Response | null {
  return id === null ? ctx.redirect('/tournament') : null
}

/** Form/query value as a scalar (arrays are not used by these controllers). */
function scalar(value: FormValue | undefined): string | null {
  if (value === undefined || value === null) return null
  return Array.isArray(value) ? value[0] ?? null : value
}

function inputRecord(params: Partial<Record<string, FormValue>>) {
  return {
    nama: scalar(params.nama),
    kelas: scalar(params.kelas),
    kategoriSeni: scalar(params.kategoriSeni),
    jabatan: scalar(params.jabatan),
    kontingen: scalar(params.kontingen),
  }
}

/* ------------------------------------------------------------------------- */
/* TournamentController                                                       */
/* ------------------------------------------------------------------------- */

registerHandler('TournamentController.index', async (ctx) => {
  return ctx.render('tournament.index', { tournamentList: getTournamentList() })
})

registerHandler('TournamentController.create', async (ctx) => {
  return ctx.render('tournament.create')
})

registerHandler('TournamentController.save', async (ctx) => {
  const params = ctx.only(['nama', 'tempat', 'waktu'])
  createTournament({ nama: scalar(params.nama), tempat: scalar(params.tempat), waktu: scalar(params.waktu) })
  return ctx.route('TournamentController.index')
})

registerHandler('TournamentController.edit', async (ctx) => {
  const tournament = findTournamentById(ctx.params.id ?? '')
  if (!tournament) return ctx.notFound()
  return ctx.render('tournament.edit', { tournament })
})

registerHandler('TournamentController.update', async (ctx) => {
  const params = ctx.only(['id', 'nama', 'tempat', 'waktu', 'url_logo_1', 'url_logo_2'])

  // Legacy: the hidden `url_logo_*` keeps the current logo; a falsy value means
  // "replace it", so the file input is uploaded (null when no file was chosen).
  const patch: Parameters<typeof updateTournament>[0] = {
    id: scalar(params.id) ?? '',
    nama: scalar(params.nama),
    tempat: scalar(params.tempat),
    waktu: scalar(params.waktu),
  }
  if (!scalar(params.url_logo_1)) patch.logo_1 = await uploadImage('logo_1', ctx)
  if (!scalar(params.url_logo_2)) patch.logo_2 = await uploadImage('logo_2', ctx)

  const updated = updateTournament(patch)
  if (!updated) return ctx.notFound()
  return ctx.route('TournamentController.index')
})

registerHandler('TournamentController.delete', async (ctx) => {
  const params = ctx.only(['id'])
  try {
    deleteTournamentAndData(scalar(params.id) ?? '')
  } catch (error) {
    // Legacy catch only `console.log(error)`s and still redirects.
    console.log(error)
  }
  return ctx.route('TournamentController.index')
})

registerHandler('TournamentController.activate', async (ctx) => {
  const params = ctx.only(['id'])
  if (!activateTournament(scalar(params.id) ?? '')) return ctx.notFound()
  return ctx.route('TournamentController.index')
})

registerHandler('TournamentController.seed', async (ctx) => {
  const result = seedTournament(ctx.params.id ?? '')
  if (!result.found) return ctx.route('TournamentController.index')
  // JSON, not a redirect (the route is a GET utility).
  return ctx.json({ success: true })
})

registerHandler('TournamentController.deleteData', async (ctx) => {
  const params = ctx.only(['id'])
  try {
    deleteTournamentData(scalar(params.id) ?? '')
    return ctx.json({ success: true })
  } catch (error) {
    console.log(error)
    return ctx.json({ success: false })
  }
})

/* ------------------------------------------------------------------------- */
/* KategoriController                                                         */
/* ------------------------------------------------------------------------- */

registerHandler('KategoriController.index', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const typeList = getKategoriList(tournamentId!)
  const kategoriSeniList = getKategoriSeniList(tournamentId!)
  return ctx.render('kategori.index', { typeList, kategoriSeniList })
})

registerHandler('KategoriController.save', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const params = ctx.only(['nama', 'type'])
  createKategori({ nama: scalar(params.nama), type: scalar(params.type) }, tournamentId!)
  return ctx.route('KategoriController.index')
})

registerHandler('KategoriController.update', async (ctx) => {
  const params = ctx.only(['id', 'nama', 'type'])
  const updated = updateKategori({ id: scalar(params.id), nama: scalar(params.nama), type: scalar(params.type) })
  if (!updated) return ctx.notFound()
  return ctx.route('KategoriController.index')
})

registerHandler('KategoriController.delete', async (ctx) => {
  const params = ctx.only(['id', 'type'])
  const deleted = deleteKategori({ id: scalar(params.id), type: scalar(params.type) })
  if (!deleted) return ctx.notFound()
  return ctx.route('KategoriController.index')
})

registerHandler('KategoriController.createSeni', async (ctx) => {
  return ctx.render('kategori.create_seni')
})

registerHandler('KategoriController.saveSeni', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const params = ctx.only(['nama', 'jenis'])
  createKategoriSeniRecord({ nama: scalar(params.nama), jenis: scalar(params.jenis) }, tournamentId!)
  return ctx.route('KategoriController.index')
})

registerHandler('KategoriController.editSeni', async (ctx) => {
  const kategori = findKategoriSeniById(ctx.params.id ?? '')
  if (!kategori) return ctx.notFound()
  return ctx.render('kategori.edit_seni', { kategori })
})

registerHandler('KategoriController.updateSeni', async (ctx) => {
  const params = ctx.only(['id', 'nama', 'jenis'])
  // Legacy `find` + dereference: a bad id is a 500, not a 404.
  updateKategoriSeniRecord({ id: scalar(params.id), nama: scalar(params.nama), jenis: scalar(params.jenis) })
  return ctx.route('KategoriController.index')
})

registerHandler('KategoriController.deleteSeni', async (ctx) => {
  // GET route used by a plain `<a href>`; bad ids keep the legacy 500.
  deleteKategoriSeniRecord(ctx.params.id ?? '')
  return ctx.route('KategoriController.index')
})

registerHandler('KategoriController.manualUpdateKategori', async (ctx) => {
  const count = manualUpdateKategoriSeni()
  return ctx.json({ success: true, count })
})

/* ------------------------------------------------------------------------- */
/* PesertaController — list/create/edit pages                                 */
/* ------------------------------------------------------------------------- */

registerHandler('PesertaController.tanding', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const pesilatList = getPesilatTandingList(tournamentId!)
  return ctx.render('peserta.tanding', { pesilatList })
})

registerHandler('PesertaController.seni', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const pesilatList = getPesilatSeniList(tournamentId!)
  return ctx.render('peserta.seni', { pesilatList })
})

registerHandler('PesertaController.official', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const officialList = getOfficialList(tournamentId!)
  return ctx.render('peserta.official', { officialList })
})

registerHandler('PesertaController.create', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const type = ctx.params.type
  const kontingenList = getKategoriListByType('KONTINGEN', tournamentId!)
  const kelasList = getKategoriListByType('KELAS', tournamentId!)
  const seniList = getKategoriListByType('SENI', tournamentId!)
  const jabatanList = getKategoriListByType('JABATAN', tournamentId!)

  return ctx.render('peserta.create', { kontingenList, kelasList, seniList, jabatanList, type })
})

registerHandler('PesertaController.edit', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const type = ctx.params.type
  const pesilat = findPeserta(type, ctx.params.id ?? '') ?? null
  // Legacy `findOrFail` answered 500 here; a missing row is a 404 in the rewrite
  // (plan §6 deviation 7 — error states may improve, happy-path bytes do not move).
  if (!pesilat) return ctx.notFound('Peserta not found')

  const kontingenList = getKategoriListByType('KONTINGEN', tournamentId!)
  const kelasList = getKategoriListByType('KELAS', tournamentId!)
  const seniList = getKategoriListByType('SENI', tournamentId!)
  const jabatanList = getKategoriListByType('JABATAN', tournamentId!)

  return ctx.render('peserta.edit', { pesilat, kontingenList, kelasList, seniList, jabatanList, type })
})

/* ------------------------------------------------------------------------- */
/* PesertaController — single row mutations (type from the BODY)              */
/* ------------------------------------------------------------------------- */

registerHandler('PesertaController.save', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  // Legacy quirk: `type` is read from the request body (`request.input`), not
  // from the `:type` path segment. Unknown types fall into the official branch.
  const type = scalar(ctx.input('type'))
  const params = ctx.only(['id', ...(pesertaTypeProps(type) ?? [])])
  createPeserta(type, inputRecord(params), tournamentId!)

  if (type === 'tanding') return ctx.route('PesertaController.tanding')
  if (type === 'seni') return ctx.route('PesertaController.seni')
  return ctx.route('PesertaController.official')
})

registerHandler('PesertaController.update', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const type = scalar(ctx.input('type'))
  const params = ctx.only(['id', ...(pesertaTypeProps(type) ?? [])])
  const updated = updatePeserta(type, scalar(params.id) ?? '', inputRecord(params), tournamentId!)
  // Legacy `find` + dereference: a bad id is a 500.
  if (!updated) throw new Error(`peserta not found: ${String(scalar(params.id))}`)

  if (type === 'tanding') return ctx.route('PesertaController.tanding')
  if (type === 'seni') return ctx.route('PesertaController.seni')
  return ctx.route('PesertaController.official')
})

registerHandler('PesertaController.delete', async (ctx) => {
  const params = ctx.only(['id', 'type'])
  const type = scalar(params.type)
  const deleted = deletePeserta(type, scalar(params.id) ?? '')
  // Legacy `find` + dereference: a bad id is a 500.
  if (!deleted) throw new Error(`peserta not found: ${String(scalar(params.id))}`)

  if (type === 'tanding') return ctx.route('PesertaController.tanding')
  if (type === 'seni') return ctx.route('PesertaController.seni')
  return ctx.route('PesertaController.official')
})

/* ------------------------------------------------------------------------- */
/* PesertaController — bulk groups (type from the PATH)                       */
/* ------------------------------------------------------------------------- */

registerHandler('PesertaController.createGroup', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const type = ctx.params.type
  const kelasList = getKelasList(tournamentId!)
  const kontingenList = getKontingenList(tournamentId!)

  // Legacy passes `peserta.create-group-tanding.edge`; the view adapter takes
  // dot names without the extension and resolves the same frozen file.
  return ctx.render('peserta.create-group-tanding', { type, kelasList, kontingenList })
})

registerHandler('PesertaController.saveGroup', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const type = ctx.params.type
  const form = ctx.only(['kontingen', 'nama', 'kelas'])
  const result = savePesertaGroup(
    { kontingen: scalar(form.kontingen), nama: form.nama, kelas: form.kelas },
    tournamentId!,
  )

  // Legacy bug fixed: missing `return` after the "kontingen not found" redirect
  // used to continue into `kontingen.id` and crash with a 500.
  if (!result.kontingenFound) {
    return ctx.route('PesertaController.createGroup', { type })
  }
  return ctx.route('PesertaController.tanding')
})

registerHandler('PesertaController.createSeniGroup', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  // This route has no `:type` param; the view still receives `type: undefined`
  // (legacy `params.type`) and its hidden input renders empty.
  const type = ctx.params.type
  const kategoriList = getKategoriListByType('SENI', tournamentId!)
  const kontingenList = getKontingenList(tournamentId!)

  return ctx.render('peserta.create-group-seni', { type, kategoriList, kontingenList })
})

registerHandler('PesertaController.saveSeniGroup', async (ctx) => {
  const tournamentId = activeTournamentId(ctx)
  const redirected = requireTournament(ctx, tournamentId)
  if (redirected) return redirected

  const form = ctx.only(['kontingen', 'nama', 'kategori'])
  const result = savePesertaSeniGroup(
    { kontingen: scalar(form.kontingen), nama: form.nama, kategori: form.kategori },
    tournamentId!,
  )

  if (!result.kontingenFound) {
    return ctx.route('PesertaController.createSeniGroup')
  }
  return ctx.route('PesertaController.seni')
})
