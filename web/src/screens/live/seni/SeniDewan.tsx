import { useParams, useSearch } from '@tanstack/react-router'
import type { SeniHalamanScreen } from '@shared/live-seni'
import {
  exportSeniPdf,
  isForPrinted,
  isForPrintedLocation,
  publishSeniScore,
  useSeniHalamanQuery,
  useSeniLive,
} from './hooks'
import { SeniDewanGanda } from './SeniDewanGanda'
import { SeniDewanRegu } from './SeniDewanRegu'
import { SeniDewanTunggal } from './SeniDewanTunggal'
import { SeniError, SeniLiveAlert, SeniLoading } from './parts'

const DEWAN_NAME: Record<SeniHalamanScreen['tipe'], string> = {
  tunggal: 'Tunggal Dewan',
  ganda: 'Ganda Dewan',
  regu: 'Regu Dewan',
}

/**
 * `/turnamen/:tid/seni/pool/:nomor/dewan` — one screen for tunggal, ganda and regu.
 *
 * The legacy server resolved `seni.<tipe>.dewan` from the running match's
 * category; the React screen reads `tipe` from the loader and renders the same
 * sheet. The socket is opened with the **match type** as `type` (the room is
 * `<tipe>-<pid>`), re-emits `get-data-pertandingan-seni` on connect, and only
 * listens to `data-pertandingan-seni` (+ the global `refresh`). Publishing is a
 * direct `seni-pengumuman-skor {pertandinganId}` emit.
 */
export function SeniDewan() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const search = useSearch({ strict: false }) as Record<string, unknown>
  const nomorPool = params.nomor ?? ''
  const forPrinted = isForPrinted(search) || isForPrintedLocation()
  const query = useSeniHalamanQuery(nomorPool, 'dewan', forPrinted)
  const page = query.data?.data

  const { payload, emit, error, clearError } = useSeniLive({
    tipe: page?.tipe ?? 'tunggal',
    pertandinganId: page?.pertandingan.id ?? null,
    name: page ? DEWAN_NAME[page.tipe] : 'Seni Dewan',
    role: 'dewan',
    initialPayload: page?.initialPayload,
    enabled: Boolean(page) && !forPrinted,
  })

  if (query.isPending) return <SeniLoading />
  if (query.isError || !page) {
    return (
      <SeniError
        message={
          query.error instanceof Error ? query.error.message : 'Data pertandingan tidak ditemukan.'
        }
      />
    )
  }

  const onPublish = () => publishSeniScore(emit, page.pertandingan.id)
  const onExportPdf = () => {
    void exportSeniPdf(page.currentUrl)
  }

  const sheetProps = {
    nomorPool,
    pertandingan: page.pertandingan,
    tournament: page.tournament,
    payload,
    forPrinted,
    onPublish,
    onExportPdf,
  }

  const sheet =
    page.tipe === 'ganda' ? (
      <SeniDewanGanda {...sheetProps} />
    ) : page.tipe === 'regu' ? (
      <SeniDewanRegu {...sheetProps} />
    ) : (
      <SeniDewanTunggal {...sheetProps} />
    )

  return (
    <>
      <SeniLiveAlert error={error} onDismiss={clearError} />
      {sheet}
    </>
  )
}
