/**
 * Tanding live-screen mutations + small persistence hooks.
 *
 * Writes keep the legacy POST routes and body shape (spec §2.5): CSRF +
 * `application/x-www-form-urlencoded`, followed by a full navigation or a loader
 * refetch — never a new write API.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import type { PertandinganId } from '@shared/live'
import { postLegacyJson, submitLegacyForm } from '../mutations'

/** Legacy form routes (kept server-side; see docs/LIVE_PORT_SPEC.md §1.2). */
export const MULAI_PERTANDINGAN_URL = '/pertandingan/jadwal/mulai-pertandingan'
export const EXPORT_PDF_URL = '/pertandingan/export-pdf'
export const PENGUMUMAN_PEMENANG_BARU_URL = '/tanding/pengumuman-pemenang-baru'
export const GET_NILAI_URL = '/pertandingan/get-nilai'

/* ------------------------------------------------------------------------- */
/* PDF export (dewan)                                                         */
/* ------------------------------------------------------------------------- */

/**
 * `.js-dewan-tanding__save-pdf` semantics (`tanding-admin.js:104-109`): set
 * `printed_url = currentUrl?for_printed=1` on the hidden form and submit it to
 * `POST /pertandingan/export-pdf`. The server renders the sheet with Chromium
 * and answers an inline PDF (`application/octet-stream`, no Content-Disposition).
 */
export function usePdfExport(currentUrl: string) {
  return useCallback(async () => {
    const separator = currentUrl.includes('?') ? '&' : '?'
    await submitLegacyForm(EXPORT_PDF_URL, {
      printed_url: `${currentUrl}${separator}for_printed=1`,
    })
  }, [currentUrl])
}

/* ------------------------------------------------------------------------- */
/* Operator "Mulai / Hentikan"                                                */
/* ------------------------------------------------------------------------- */

export interface StartStopMatchInput {
  id: number | string
  nomorGelanggang: string | number
  /** `"BELUM_DIMULAI"` only for Hentikan; absent ⇒ start. */
  status?: string
  /**
   * The **previously active** match id (`data-aktif`), emitted as a bare
   * `refresh-pertandingan` payload after the POST succeeds. May be empty on the
   * first match of a venue ⇒ no emit (legacy `if (socket && aktifId)`).
   */
  aktifId?: PertandinganId | null
}

export interface UseMatchStartStopOptions {
  /** Called after a successful POST with the old active id. */
  onRefresh?: (aktifId: PertandinganId | null) => void
  /** Called after the refresh hook (e.g. to refetch the loader). */
  onDone?: () => void
}

/**
 * `digisilat-admin.js:591-613` choreography:
 * POST `{ id, nomor_gelanggang, status? }` with `_csrf`, then emit
 * `refresh-pertandingan(oldActiveId)` and reload/refetch the screen.
 */
export function useMatchStartStop(options: UseMatchStartStopOptions = {}) {
  const optionsRef = useRef(options)
  optionsRef.current = options

  return useCallback(async (input: StartStopMatchInput) => {
    await postLegacyJson(MULAI_PERTANDINGAN_URL, {
      id: input.id,
      nomor_gelanggang: input.nomorGelanggang,
      status: input.status,
    })
    optionsRef.current.onRefresh?.(input.aktifId ?? null)
    optionsRef.current.onDone?.()
  }, [])
}

/* ------------------------------------------------------------------------- */
/* Winner announcement (admin + dewan)                                        */
/* ------------------------------------------------------------------------- */

export interface PengumumanPemenangFields {
  pertandingan_id: number | string
  /** `"Merah"` / `"Biru"` exactly like the legacy `<select>`. */
  sudut: string
  alasan_kemenangan: string
  /** Only rendered for Menang Angka. */
  poin_merah?: number | string
  poin_biru?: number | string
  /** One radio per tied judge, values `"merah"` / `"biru"`. */
  pemenang_juri?: Record<number | string, string>
  /** Explicit same-origin path (legacy rendered an empty `{{url}}`, Q16). */
  url: string
}

/**
 * `partials/pengumuman.edge` form POST → `TandingController.pengumumanPemenangBaru`
 * (302 to `url`; the server only accepts same-origin paths). Announcement does
 * not change the match status, so the dewan page keeps resolving (Q17).
 */
export async function submitPengumumanPemenang(fields: PengumumanPemenangFields) {
  const body: Record<string, string | number> = {
    pertandingan_id: fields.pertandingan_id,
    sudut: fields.sudut,
    alasan_kemenangan: fields.alasan_kemenangan,
    url: fields.url,
  }
  // Menang Angka stores the real points; every other reason stores a 1/0 flag
  // server-side from the same fields, so they are only sent when present.
  if (fields.poin_merah !== undefined) body['poin_merah'] = fields.poin_merah
  if (fields.poin_biru !== undefined) body['poin_biru'] = fields.poin_biru
  for (const [juri, pemenang] of Object.entries(fields.pemenang_juri ?? {})) {
    body[`pemenang_juri_${juri}`] = pemenang
  }
  await submitLegacyForm(PENGUMUMAN_PEMENANG_BARU_URL, body)
}

/** Response of `GET /pertandingan/get-nilai` (Menang Angka tie-break helper). */
export const juriSeriSchema = z.strictObject({
  nomor_juri: z.number().int(),
  nilai_merah: z.number(),
  nilai_biru: z.number(),
  hukuman_merah: z.number(),
  hukuman_biru: z.number(),
})
export type JuriSeri = z.infer<typeof juriSeriSchema>

const juriSeriResponseSchema = z.strictObject({ juri_seri: z.array(juriSeriSchema) })

/**
 * Legacy `$.get('/pertandingan/get-nilai', {pertandingan_id})`
 * (`digisilat-admin.js:744-766`). Only called for **Menang Angka**.
 */
export async function fetchNilaiSeri(pertandinganId: number | string): Promise<JuriSeri[]> {
  const response = await fetch(
    `${GET_NILAI_URL}?pertandingan_id=${encodeURIComponent(String(pertandinganId))}`,
    { headers: { accept: 'application/json' } },
  )
  if (!response.ok) {
    throw new Error(`Gagal memuat nilai juri seri (HTTP ${response.status}).`)
  }
  const parsed = juriSeriResponseSchema.safeParse(await response.json())
  if (!parsed.success) {
    throw new Error('Respons nilai juri seri tidak sesuai kontrak.')
  }
  return parsed.data.juri_seri
}

/* ------------------------------------------------------------------------- */
/* Juri slot                                                                  */
/* ------------------------------------------------------------------------- */

const JURI_SLOT_NAMES = ['1', '2', '3', '4', '5'] as const

export function isJuriSlot(value: unknown): value is string {
  return typeof value === 'string' && (JURI_SLOT_NAMES as readonly string[]).includes(value)
}

export interface UseJuriSlotResult {
  /** Selected judge `"1".."5"`, or `null` when the modal must be shown. */
  nomorJuri: string | null
  select: (slot: string) => void
}

/**
 * Selected judge number, persisted in `sessionStorage` so a `refresh` reload no
 * longer loses it (`audit 05 §3.2`, spec Q11 — deliberate small UX fix).
 *
 * `?nomor_juri=N` is honoured too (the legacy template supported it, the admin
 * links never added it — spec Q32).
 */
export function useJuriSlot(
  storageKey: string,
  queryNomorJuri?: string | null,
): UseJuriSlotResult {
  const [nomorJuri, setNomorJuri] = useState<string | null>(() => {
    if (isJuriSlot(queryNomorJuri)) return queryNomorJuri
    try {
      const stored = window.sessionStorage.getItem(storageKey)
      return isJuriSlot(stored) ? stored : null
    } catch {
      return null
    }
  })

  // The loader (and therefore `?nomor_juri`) resolves after mount.
  useEffect(() => {
    if (!isJuriSlot(queryNomorJuri)) return
    setNomorJuri((current) => current ?? queryNomorJuri)
  }, [queryNomorJuri])

  const select = useCallback(
    (slot: string) => {
      if (!isJuriSlot(slot)) return
      setNomorJuri(slot)
      try {
        window.sessionStorage.setItem(storageKey, slot)
      } catch {
        // Private mode / storage disabled: the in-memory slot still works.
      }
    },
    [storageKey],
  )

  return { nomorJuri, select }
}
