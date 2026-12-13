import { useParams } from '@tanstack/react-router'
import { getJuri, useJuriSlot, useSeniHalamanQuery, useSeniLive } from './hooks'
import { SeniError, SeniLiveAlert, SeniLoading } from './parts'
import { SeniJuriGanda } from './SeniJuriGanda'
import { SeniJuriRegu } from './SeniJuriRegu'
import { SeniJuriTunggal } from './SeniJuriTunggal'

const JURI_NAME = { tunggal: 'Tunggal Juri', ganda: 'Ganda Juri', regu: 'Regu Juri' } as const

export function SeniJuri() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomorPool = params.nomor ?? ''
  const query = useSeniHalamanQuery(nomorPool, 'juri', false)
  const page = query.data?.data
  const pertandinganId = page?.pertandingan.id ?? null

  const { nomorJuri, setNomorJuri } = useJuriSlot(pertandinganId)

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
