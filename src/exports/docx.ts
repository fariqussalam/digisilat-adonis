/**
 * DOCX print rendering — parity port of the four `easy-template-x` endpoints.
 *
 * Legacy behaviour (`docs/audit/07-assets-io-ops.md` §4.3-§4.4,
 * `docs/audit/03-tanding-engine.md` §6.1):
 *
 * | endpoint | template | data |
 * |---|---|---|
 * | `GET pertandingan/cetak-jadwal-tanding/all` | `template-gelanggang-list-all.docx` | `{ pertandinganList }` |
 * | `GET pertandingan/cetak-jadwal-gelanggang` | `template-gelanggang-list.docx` | `{ jadwalList: [{ nomor_gelanggang, pertandinganList }] }` |
 * | `GET pertandingan/cetak-jadwal/pool/:nomor_pool` | `template-pool-list.docx` | `{ nomor_pool, pertandinganList }` |
 * | `GET pertandingan/cetak-jadwal/all-pool` | `template-pool-list.docx` | `{ pool: [{ idx, nomor_pool, pertandinganList }] }` |
 *
 * The templates are read from `config.paths.templates` on every call — they are
 * never bundled/copied. Rows are passed through untouched: the sorting and
 * `'-'` fallbacks are controller/service concerns in legacy
 * (`JadwalTandingController.js:193-234,236-281`, `JadwalSeniController.js:142-217`)
 * and must stay there, because the sorts happen *before* rendering and the
 * result is observable (`idx` is assigned before the re-sort, so the "No"
 * column can be out of order — audited quirk).
 *
 * KNOWN LEGACY TEMPLATE QUIRK (verified against the running legacy oracle):
 * the whole body of `template-pool-list.docx` sits inside `{#pool}…{/pool}`.
 * The single-pool endpoint nevertheless passes `{ nomor_pool, pertandinganList }`
 * without a `pool` key (`JadwalSeniController.js:161-166`), so the rendered
 * document contains only the outer `PENYISIHAN / HARI, TANGGAL / WAKTU` header —
 * the pool table is dropped. easy-template-x 2.0.0 and 8.1.1 both behave this
 * way, so we reproduce legacy exactly and do not silently invent a `pool`
 * wrapper here. If a later phase decides to fix the print, it must pass
 * `{ pool: [{ idx, nomor_pool, pertandinganList }] }` for the single-pool case
 * and update the parity expectation; the data builders are typed below.
 *
 * Library note: legacy used easy-template-x 2.0.0; the rewrite pins 8.1.1
 * (frozen dependency). The API (`new TemplateHandler().process(buffer, data)`)
 * is unchanged and the rendered text is equivalent; ZIP/XML bytes are not
 * byte-identical across major versions (verified v2-vs-v8 text comparison).
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TemplateHandler, type TemplateData } from 'easy-template-x'
import { config } from '../config'

/** The only three templates legacy consumes (`docs/audit/07` §4.4). */
export const DOCX_TEMPLATES = {
  jadwalTandingAll: 'template-gelanggang-list-all.docx',
  jadwalTandingGelanggang: 'template-gelanggang-list.docx',
  jadwalSeniPool: 'template-pool-list.docx',
} as const

export type DocxTemplateName = (typeof DOCX_TEMPLATES)[keyof typeof DOCX_TEMPLATES]

const DOCX_TEMPLATE_NAMES: readonly string[] = Object.values(DOCX_TEMPLATES)

/**
 * One row of the tanding print DTO (`JadwalTandingController.js:201-218,245-263`):
 * `{ idx?, id, ronde, kelas: kelas.nama, jenis, nomor_partai, kelas_id,
 * nomor_gelanggang, merah_nama, merah_kontingen, biru_nama, biru_kontingen }`.
 * `'-'` is substituted by the caller when a side is null, matching legacy.
 */
export interface TandingJadwalRow {
  /** Only assigned by `cetakJadwal` (per-gelanggang print); not by the "all" print. */
  idx?: number
  id?: number | string
  ronde?: number | string | null
  kelas: string
  jenis?: string | null
  nomor_partai: number | string | null
  kelas_id?: number | string | null
  nomor_gelanggang: number | string | null
  merah_nama: string
  merah_kontingen: string
  biru_nama: string
  biru_kontingen: string
}

/** Data for `template-gelanggang-list-all.docx` — the `{pertandinganList}` table. */
export interface JadwalTandingAllData {
  pertandinganList: TandingJadwalRow[]
}

/** Data for `template-gelanggang-list.docx` — legacy always passes one entry. */
export interface JadwalTandingGelanggangData {
  jadwalList: Array<{
    nomor_gelanggang: number | string
    pertandinganList: TandingJadwalRow[]
  }>
}

/**
 * One row of the seni print DTO (`JadwalSeniController.js:147-158,177-188`):
 * `{ id, kategori: kategori.nama, kontingen: kontingen.nama, nomor_penampil,
 * pesilat: pesilat.nama, kategori_id }` (plus `nomor_pool` in the all-pool map).
 */
export interface SeniJadwalRow {
  id?: number | string
  kategori?: string
  kontingen: string
  nomor_penampil: number | string | null
  pesilat: string
  kategori_id?: number | string
  /** Only populated by the all-pool endpoint. */
  nomor_pool?: number | string
}

/** Data for `template-pool-list.docx` in single-pool mode (legacy shape). */
export interface JadwalSeniPoolData {
  nomor_pool: number | string
  pertandinganList: SeniJadwalRow[]
}

/** Data for `template-pool-list.docx` in all-pool mode. */
export interface JadwalSeniAllPoolData {
  pool: Array<{
    /** 1-based loop counter assigned by the controller (`_.each(_.keys(poolMap))`). */
    idx: number
    nomor_pool: number | string
    pertandinganList: SeniJadwalRow[]
  }>
}

export type DocxTemplateData =
  | JadwalTandingAllData
  | JadwalTandingGelanggangData
  | JadwalSeniPoolData
  | JadwalSeniAllPoolData

export interface RenderDocxOptions {
  /** Defaults to `config.paths.templates` (tests may override). */
  templatesDir?: string
}

export function renderDocx(
  templateName: 'template-gelanggang-list-all.docx',
  data: JadwalTandingAllData,
  options?: RenderDocxOptions,
): Promise<Buffer>
export function renderDocx(
  templateName: 'template-gelanggang-list.docx',
  data: JadwalTandingGelanggangData,
  options?: RenderDocxOptions,
): Promise<Buffer>
export function renderDocx(
  templateName: 'template-pool-list.docx',
  data: JadwalSeniPoolData | JadwalSeniAllPoolData,
  options?: RenderDocxOptions,
): Promise<Buffer>
export function renderDocx(
  templateName: DocxTemplateName,
  data: DocxTemplateData,
  options?: RenderDocxOptions,
): Promise<Buffer>
/**
 * Render one of the three frozen DOCX templates with legacy data shapes.
 *
 * `templateName` is the file name inside `templates/` (allow-listed: a template
 * name is request-adjacent in some call paths, so path traversal is rejected).
 */
export async function renderDocx(
  templateName: DocxTemplateName,
  data: DocxTemplateData,
  options: RenderDocxOptions = {},
): Promise<Buffer> {
  if (!DOCX_TEMPLATE_NAMES.includes(templateName)) {
    throw new Error(
      `Unknown DOCX template ${JSON.stringify(templateName)}; expected one of ${DOCX_TEMPLATE_NAMES.join(', ')}`,
    )
  }

  const templatesDir = options.templatesDir ?? config.paths.templates
  const template = await readFile(join(templatesDir, templateName))

  // Legacy instantiates a handler per request (`JadwalTandingController.js:225,270`;
  // `JadwalSeniController.js:161,197`). The handler is stateless; keep the same
  // construction so options/defaults match the legacy engine call exactly.
  const handler = new TemplateHandler()
  // easy-template-x types data as an index-signature `TemplateData`; our
  // explicit per-template shapes are the same JSON objects.
  const document = await handler.process(template, data as unknown as TemplateData)

  return Buffer.isBuffer(document) ? document : Buffer.from(document)
}
