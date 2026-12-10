/**
 * `UndianController` + `FileController` HTTP ports (P3).
 *
 * All URLs, redirects and JSON shapes follow
 * `legacy/app/Controllers/Http/UndianController.js`. The exported xlsx is
 * written by `src/exports/xlsx.ts`; the browser still fetches it with the
 * legacy two-request flow (`POST /undian/export` -> `{filename}` >
 * `GET /file/download?filename=…`), but the download route is hardened to the
 * two allowed roots (plan §6 deviation 1).
 */
import type { HandlerContext } from '../context'
import { registerHandler } from '../registry'
import {
  downloadBasename,
  drawUndian,
  exportUndianXlsx,
  getUndianSeniPage,
  getUndianTandingPage,
  lockUndian,
  resolveDownloadTarget,
  UndianError,
} from '../../domain/undian'
import { getSetting } from '../../db/repos'
import { BracketExportError } from '../../exports/xlsx'
import type { FormValue } from '../body'

/** Collapse `string | string[] | null` form values to the first scalar. */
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

registerHandler('UndianController.tanding', async (ctx) => {
  const activeId = tournamentId(ctx)
  if (activeId === null) return ctx.redirect('/tournament')
  const locals = getUndianTandingPage(activeId, scalar(ctx.query.kelas))
  return ctx.render('undian.tanding', locals as unknown as Record<string, unknown>)
})

registerHandler('UndianController.seni', async (ctx) => {
  const activeId = tournamentId(ctx)
  if (activeId === null) return ctx.redirect('/tournament')
  const locals = getUndianSeniPage(activeId, scalar(ctx.query.kategori))
  return ctx.render('undian.seni', locals as unknown as Record<string, unknown>)
})

registerHandler('UndianController.undi', async (ctx) => {
  const activeId = tournamentId(ctx)
  if (activeId === null) return ctx.redirect('/tournament')
  const params = ctx.only(['kategori', 'type'])
  const kategori = scalar(params.kategori)
  const type = scalar(params.type)

  if (!kategori) {
    // Legacy crashed (`Kelas.find(undefined)` -> TypeError). No UI path sends
    // an empty kategori (the client guards), so answer a clear 400.
    return ctx.text('kategori is required', 400)
  }

  try {
    drawUndian({ kategori, type }, { id: activeId })
  } catch (error) {
    if (error instanceof UndianError) {
      return ctx.text(`${error.code}: ${error.message}`, error.code === 'NOT_FOUND' ? 404 : 500)
    }
    throw error
  }
  // Legacy always redirects to the tanding page, even for `type=seni`
  // (`UndianController.js:139`); the client reloads in place so it is invisible.
  return ctx.route('UndianController.tanding')
})

registerHandler('UndianController.bagan', async (ctx) => {
  if (!ctx.activeTournament) return ctx.redirect('/tournament')
  const templateBagan = getSetting('TEMPLATE_BAGAN')
  return ctx.render('undian.bagan', { templateBagan })
})

registerHandler('UndianController.exportExcel', async (ctx) => {
  if (!ctx.activeTournament) return ctx.redirect('/tournament')
  const id = scalar(ctx.only(['id']).id)
  const undianId = id === null ? NaN : Number(id)
  if (!Number.isFinite(undianId)) return ctx.text('id is required', 400)

  try {
    const result = await exportUndianXlsx(undianId)
    return ctx.json({ filename: result.relativePath })
  } catch (error) {
    if (error instanceof BracketExportError) {
      if (error.code === 'NO_BRACKET_SHEET') {
        // Legacy `return null` -> empty 200 instead of `{filename}`.
        return ctx.html('')
      }
      return ctx.text(`export failed: ${error.message}`, 500)
    }
    if (error instanceof UndianError) {
      return ctx.text(`${error.code}: ${error.message}`, error.code === 'NOT_FOUND' ? 404 : 500)
    }
    throw error
  }
})

registerHandler('UndianController.kunciUndian', async (ctx) => {
  const id = scalar(ctx.get('id'))
  const tipe = scalar(ctx.get('tipe'))
  const undianId = id === null ? NaN : Number(id)
  if (!Number.isFinite(undianId)) return ctx.notFound()

  let undian
  try {
    undian = lockUndian(undianId)
  } catch (error) {
    if (error instanceof UndianError && error.code === 'NOT_FOUND') return ctx.notFound()
    throw error
  }

  // Legacy builds these redirect strings by hand (`:210-214`).
  if (tipe === 'tanding') {
    return ctx.redirect(`/undian/tanding?kelas=${undian.kelas_id}`)
  }
  return ctx.redirect(`/undian/seni?kategori=${undian.kategori_seni_id}`)
})

registerHandler('FileController.download', async (ctx) => {
  const filename = scalar(ctx.get('filename'))
  if (!filename) {
    // Legacy `if (filename)` fell through to an empty 200.
    return new Response(null, { status: 200 })
  }
  const target = resolveDownloadTarget(filename)
  if (!target) return ctx.notFound()
  return ctx.streamFile(target, { filename: downloadBasename(target) })
})
