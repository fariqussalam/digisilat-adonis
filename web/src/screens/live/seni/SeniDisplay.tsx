import { useParams } from '@tanstack/react-router'
import type { SeniLivePayload } from '@shared/live-seni'
import {
  anyDiskualifikasi,
  getJuri,
  isGandaJuri,
  isTunggalReguJuri,
  nilaiHukumanGandaLabel,
  totalNilaiGanda,
  totalNilaiHukuman,
  totalNilaiJurus,
  totalNilaiTunggalRegu,
  useSeniClock,
  useSeniHalamanQuery,
  useSeniLive,
} from './hooks'
import { DisplayHeader, SeniError, SeniLiveAlert, SeniLoading } from './parts'

const JURI_LIST = [1, 2, 3, 4, 5]

const TYPE_LABEL = { tunggal: 'TUNGGAL', ganda: 'GANDA', regu: 'REGU' } as const

/**
 * `/turnamen/:tid/seni/pool/:nomor/display` — the arena scoreboard for all three types.
 *
 * Legacy picked `{tipe}-display.js` server-side; here the type comes from the
 * loader/payload. The publish reveal is pure derived state from `skor_akhir`:
 * top juror **blue**, bottom **red** (the display disagrees with the dewan on
 * purpose, Q28), the pengumuman row unhides and the total table appears.
 *
 * The clock is a count-up easytimer replacement; `timer-command` is applied with
 * the seni semantics (`stop` re-seeds from `countdown` elapsed seconds).
 */
export function SeniDisplay() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomorPool = params.nomor ?? ''
  const query = useSeniHalamanQuery(nomorPool, 'display', false)
  const page = query.data?.data

  const { payload, timer, error, clearError } = useSeniLive({
    tipe: page?.tipe ?? 'tunggal',
    pertandinganId: page?.pertandingan.id ?? null,
    name: page ? `${cap(page.tipe)} Display` : 'Seni Display',
    role: 'display',
    initialPayload: page?.initialPayload,
    enabled: Boolean(page),
  })

  // Server-authoritative count-up clock: the v2 timer frame re-anchors it every
  // 100 ms, so a display reload/late join shows the real elapsed time.
  const clock = useSeniClock(0, timer)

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

  const skor = payload?.skor_akhir ?? null
  // Legacy tunggal/regu display handlers `return` on DIS before the publish
  // reveal, so a disqualified performance never paints the total/announcement.
  const reveal = page.tipe === 'ganda' || !anyDiskualifikasi(payload) ? skor : null
  const top = reveal?.juriTeratas.nomorJuri ?? null
  const bottom = reveal?.juriTerendah.nomorJuri ?? null
  const name = payload?.pesilat?.nama ?? page.pertandingan.pesilat?.nama ?? ''
  const kontingen = payload?.pesilat?.kontingen?.nama ?? page.pertandingan.kontingen?.nama ?? ''
  const pool = payload?.nomor_pool ?? page.pertandingan.nomor_pool
  const penampil = payload?.nomor_penampil ?? page.pertandingan.nomor_penampil

  const colorFor = (nomorJuri: number) => {
    if (top === nomorJuri) return { backgroundColor: 'blue', color: 'white' }
    if (bottom === nomorJuri) return { backgroundColor: 'red', color: 'white' }
    return undefined
  }

  const headerClass = `js-${page.tipe}-display__nomor-juri`

  return (
    <div className="container" style={{ width: '100%' }}>
      <SeniLiveAlert error={error} onDismiss={clearError} />
      <DisplayHeader tournament={page.tournament} pertandingan={page.pertandingan} />
      <div className="row">
        <div className="col-sm-12" style={{ marginLeft: '10px' }}>
          <table className="table" style={{ fontSize: '32px' }}>
            <thead>
              <tr>
                <th style={{ fontSize: '25px' }}>{name}</th>
                {JURI_LIST.map((nomorJuri) => (
                  <th
                    key={nomorJuri}
                    className={`text-center ${headerClass}`}
                    data-juri={nomorJuri}
                    style={colorFor(nomorJuri)}
                  >
                    JURI {nomorJuri}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {page.tipe === 'tunggal' || page.tipe === 'regu' ? (
                <TunggalReguRows tipe={page.tipe} payload={payload} colorFor={colorFor} />
              ) : (
                <GandaRows payload={payload} colorFor={colorFor} />
              )}
              <PengumumanRow tipe={page.tipe} skor={reveal} colorFor={colorFor} />
            </tbody>
          </table>
        </div>
      </div>
      <div>
        <div className="row">
          <div className="col-sm-4">
            <table className="table" style={{ fontSize: '20px' }}>
              <thead>
                <tr>
                  <th className="text-center bg-primary">{TYPE_LABEL[page.tipe]}</th>
                </tr>
              </thead>
              <tbody style={{ backgroundColor: 'green', color: 'white' }}>
                <tr>
                  <td
                    className={`text-center bg-primary ${
                      page.tipe === 'tunggal' ? 'js-tunggal-display__pool' : 'pool'
                    }`}
                  >
                    Pool {pool ?? ''} / Penampil {penampil ?? ''}
                  </td>
                </tr>
                <tr>
                  <td
                    className={`text-center bg-primary ${
                      page.tipe === 'tunggal' ? 'js-tunggal-display__kontingen' : 'kontingen'
                    }`}
                  >
                    {kontingen}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="col-sm-4 col-md-4">
            <div
              className="lead js-timer-clock text-center"
              style={{ fontSize: page.tipe === 'tunggal' ? '100px' : '110px' }}
            >
              {clock.formatted}
            </div>
          </div>
          <div className="col-sm-4">
            <table
              className={`js-${page.tipe}-display__tabel-total table table-striped table-bordered table-condensed`}
              style={{ fontSize: '60px' }}
              hidden={!reveal}
            >
              <thead>
                <tr>
                  <th>SKOR</th>
                  <th
                    className={`text-center ${
                      page.tipe === 'tunggal' ? 'total-skor' : 'skor'
                    }`}
                    style={{ backgroundColor: 'green', color: 'white' }}
                  >
                    {reveal ? reveal.totalNilai : ''}
                  </th>
                </tr>
              </thead>
              <tbody style={{ backgroundColor: 'green', color: 'white' }}></tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}

type ColorFor = (nomorJuri: number) => { backgroundColor: string; color: string } | undefined

function cellValue(
  payload: SeniLivePayload | null,
  nomorJuri: number,
  pick: (juri: NonNullable<ReturnType<typeof getJuri>>) => string | number,
): string | number {
  const juri = getJuri(payload, nomorJuri)
  if (!juri) return 0
  return pick(juri)
}

function TunggalReguRows({
  tipe,
  payload,
  colorFor,
}: {
  tipe: 'tunggal' | 'regu'
  payload: SeniLivePayload | null
  colorFor: ColorFor
}) {
  const disqualified = anyDiskualifikasi(payload)
  const classFor = (row: string) => (tipe === 'tunggal' ? `js-tunggal-display__${row}` : '')
  const cellClass = (row: string) => (tipe === 'tunggal' ? classFor(row) : 'js-regu-display__nilai')

  const dataAttr = (row: string, nomorJuri: number) =>
    tipe === 'regu'
      ? { 'data-tipe': row.replace('nilai-', ''), 'data-juri': nomorJuri }
      : { 'data-juri': nomorJuri }

  const rows: Array<{
    key: string
    label: string
    labelClass: string
    pick: (juri: NonNullable<ReturnType<typeof getJuri>>) => number
  }> = [
    {
      key: 'nilai-kebenaran',
      label: 'NILAI KEBENARAN',
      labelClass: 'success',
      pick: (juri) => (isTunggalReguJuri(juri) ? totalNilaiJurus(juri) : 0),
    },
    {
      key: tipe === 'tunggal' ? 'nilai-kemantapan' : 'nilai-kekompakan',
      label: tipe === 'tunggal' ? 'KEMANTAPAN' : 'KEKOMPAKAN',
      labelClass: 'active',
      pick: (juri) => (isTunggalReguJuri(juri) ? juri.kemantapan : 0),
    },
    {
      key: 'nilai-hukuman',
      label: 'HUKUMAN',
      labelClass: 'danger',
      pick: (juri) => (isTunggalReguJuri(juri) ? totalNilaiHukuman(juri) : 0),
    },
    {
      key: 'nilai-total',
      label: 'TOTAL',
      labelClass: 'info',
      pick: (juri) => (isTunggalReguJuri(juri) ? totalNilaiTunggalRegu(juri) : 0),
    },
  ]

  return (
    <>
      {rows.map((row) => (
        <tr key={row.key} className="text-center">
          <td className={`text-left ${row.labelClass}`}>{row.label}</td>
          {JURI_LIST.map((nomorJuri) => (
            <td
              key={nomorJuri}
              className={cellClass(row.key)}
              {...dataAttr(row.key, nomorJuri)}
              style={colorFor(nomorJuri)}
            >
              {disqualified ? 'DIS' : cellValue(payload, nomorJuri, row.pick)}
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

function GandaRows({
  payload,
  colorFor,
}: {
  payload: SeniLivePayload | null
  colorFor: ColorFor
}) {
  const rows: Array<{
    key: string
    dataNilai: string
    label: string
    labelClass: string
    pick: (juri: NonNullable<ReturnType<typeof getJuri>>) => string | number
  }> = [
    {
      key: 'teknik-serang-bela',
      dataNilai: 'teknik-serang-bela',
      label: 'SERANG BELA',
      labelClass: 'success',
      pick: (juri) => (isGandaJuri(juri) ? juri.nilaiSerangBela : 0),
    },
    {
      key: 'kekompakan',
      dataNilai: 'kekompakan',
      label: 'KEKOMPAKAN',
      labelClass: 'active',
      pick: (juri) => (isGandaJuri(juri) ? juri.nilaiKemantapan : 0),
    },
    {
      key: 'penghayatan',
      dataNilai: 'penghayatan',
      label: 'PENGHAYATAN',
      labelClass: 'active',
      pick: (juri) => (isGandaJuri(juri) ? juri.nilaiPenghayatan : 0),
    },
    {
      key: 'hukuman',
      dataNilai: '',
      label: 'HUKUMAN',
      labelClass: 'danger',
      pick: (juri) => (isGandaJuri(juri) ? nilaiHukumanGandaLabel(juri) : 0),
    },
    {
      key: 'total',
      dataNilai: '',
      label: 'TOTAL',
      labelClass: 'info',
      pick: (juri) => (isGandaJuri(juri) ? totalNilaiGanda(juri) : 0),
    },
  ]

  return (
    <>
      {rows.map((row) => (
        <tr key={row.key} className="text-center">
          <td className={`text-left ${row.labelClass}`}>{row.label}</td>
          {JURI_LIST.map((nomorJuri) => {
            const juri = getJuri(payload, nomorJuri)
            const dis = juri?.diskualifikasi === true
            return (
              <td
                key={nomorJuri}
                className={
                  row.key === 'hukuman'
                    ? 'js-ganda-display__nilai-hukuman'
                    : row.key === 'total'
                      ? 'js-ganda-display__nilai-total'
                      : 'js-ganda-display__nilai'
                }
                data-nilai={row.dataNilai || undefined}
                data-juri={nomorJuri}
                style={dis ? undefined : colorFor(nomorJuri)}
              >
                {dis ? 'DIS' : cellValue(payload, nomorJuri, row.pick)}
              </td>
            )
          })}
        </tr>
      ))}
    </>
  )
}

function PengumumanRow({
  tipe,
  skor,
  colorFor,
}: {
  tipe: 'tunggal' | 'ganda' | 'regu'
  skor: SeniLivePayload['skor_akhir']
  colorFor: ColorFor
}) {
  const top = skor?.juriTeratas.nomorJuri ?? null
  const bottom = skor?.juriTerendah.nomorJuri ?? null
  const label = (nomorJuri: number) => {
    if (top === nomorJuri) return 'Tertinggi'
    if (bottom === nomorJuri) return 'Terendah'
    return ''
  }

  return (
    <tr className={`text-center js-${tipe}-display__pengumuman`} hidden={!skor}>
      <td className="text-left"></td>
      {JURI_LIST.map((nomorJuri) => (
        <td
          key={nomorJuri}
          className={`js-${tipe}-display__pengumuman-juri`}
          data-juri={nomorJuri}
          style={colorFor(nomorJuri)}
        >
          {label(nomorJuri)}
        </td>
      ))}
    </tr>
  )
}

function cap(tipe: 'tunggal' | 'ganda' | 'regu'): string {
  return tipe.charAt(0).toUpperCase() + tipe.slice(1)
}
