import { useParams } from '@tanstack/react-router'
import { getJuri, useJuriSlot, useSeniHalamanQuery, useSeniLive } from './hooks'
import { SeniError, SeniLiveAlert, SeniLoading } from './parts'
import { SeniJuriGanda } from './SeniJuriGanda'
import { SeniJuriRegu } from './SeniJuriRegu'
import { SeniJuriTunggal } from './SeniJuriTunggal'

const JURI_NAME = { tunggal: 'Tunggal Juri', ganda: 'Ganda Juri', regu: 'Regu Juri' } as const

/**
 * `/turnamen/:tid/seni/pool/:nomor/juri` — one judge pad for tunggal, ganda and regu.
 *
 * The legacy templates each loaded a separate module and the server picked the
 * view from the running match category; here `tipe` comes from the loader and
 * the matching pad renders. The selected judge number is **per page** and is
 * persisted in sessionStorage (legacy lost it on refresh, Q11) — the payload
 * handler still bails until a judge is chosen, exactly like
 * `dewanJuri[state.nomorJuri]` being `undefined`.
 */
export function SeniJuri() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomorPool = params.nomor ?? ''
  const query = useSeniHalamanQuery(nomorPool, 'juri', false)
  const page = query.data?.data
  const pertandinganId = page?.pertandingan.id ?? null

  const { nomorJuri, setNomorJuri } = useJuriSlot(pertandinganId)

  // The v2 token is judge-scoped: the socket connects (and re-tokens) only once
  // a slot is chosen, and a slot-less pad drops emits (legacy UX preserved).
  const { payload, emit, error, clearError } = useSeniLive({
    tipe: page?.tipe ?? 'tunggal',
    pertandinganId,
    name: page ? JURI_NAME[page.tipe] : 'Seni Juri',
    role: 'juri',
    judgeNo: nomorJuri,
    initialPayload: page?.initialPayload,
    enabled: Boolean(page),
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

  const juri = getJuri(payload, nomorJuri)
  const onSelectJuri = (value: number) => {
    setNomorJuri(value)
    emit('get-data-pertandingan-seni', { pertandinganId: page.pertandingan.id })
  }
  const onRequestData = () => {
    emit('get-data-pertandingan-seni', { pertandinganId: page.pertandingan.id })
  }

  const sheetProps = {
    pertandinganId: page.pertandingan.id,
    nomorJuri,
    juri,
    emit,
    onSelectJuri,
    onRequestData,
  }

  const sheet =
    page.tipe === 'ganda' ? (
      <SeniJuriGanda {...sheetProps} />
    ) : page.tipe === 'regu' ? (
      <SeniJuriRegu {...sheetProps} />
    ) : (
      <SeniJuriTunggal {...sheetProps} />
    )

  return (
    <>
      <SeniLiveAlert error={error} onDismiss={clearError} />
      {sheet}
    </>
  )
}
