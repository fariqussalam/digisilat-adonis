/**
 * `/tanding/gelanggang/:n/display` — the arena scoreboard.
 *
 * Port of `resources/views/tanding/display.edge` + `tanding-display.js`
 * (spec §3.3). Every `.js-tanding-display-*` class, `data-*` attribute and
 * inline colour is preserved; values are projections of the last
 * `data-pertandingan` payload (`useMatchState`) and the local count-down clock.
 *
 * Spec fixes: the winner branch only fires for `MERAH`/`BIRU` (Q1), `skor_*`
 * falls back to 0 (Q2) and null/bye participants render safely (Q3). The vote
 * counts are still overwritten by `skor_*` after a winner exists (Q4, parity).
 *
 * The winner glow used to come from `glow-css@0.2.0` on unpkg; it is
 * reimplemented inline here so offline venues keep the effect (Q37).
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useParams } from '@tanstack/react-router'
import type { NilaiWire, TandingPayloadWire } from '@shared/live'
import {
  TANDING_RONDE,
  TANDING_SUDUT,
  emitGetDataPertandingan,
  getJudges,
  getRingkasanNilai,
  getTotal,
  parseHasilSeri,
  useMatchState,
  usePertandinganSocket,
  useTimer,
  useTimerRemote,
} from '../../../lib/live'
import { useTandingHalamanScreen } from '../../../lib/live/loader'
import { kelasNama, pesertaKontingen, pesertaNama, winnerSide } from './helpers'

const GLOW_STYLE = `
@keyframes digisilat-glow-danger {
  from { box-shadow: 0 0 6px rgba(220, 53, 69, .55); }
  to   { box-shadow: 0 0 22px rgba(220, 53, 69, .95); }
}
@keyframes digisilat-glow-primary {
  from { box-shadow: 0 0 6px rgba(0, 123, 255, .55); }
  to   { box-shadow: 0 0 22px rgba(0, 123, 255, .95); }
}
.glow-img-danger { animation: digisilat-glow-danger 1s ease-in-out infinite alternate; }
.glow-img-primary { animation: digisilat-glow-primary 1s ease-in-out infinite alternate; }
`

interface ScoreCellProps {
  sudut: 'merah' | 'biru'
  ronde: number | 'total'
  juri: number
  children: ReactNode
}

function ScoreCell({ sudut, ronde, juri, children }: ScoreCellProps) {
  return (
    <td
      className={`js-tanding-display__nilai sisi-${ronde === 'total' ? 'total' : sudut}`}
      data-ronde={ronde}
      data-juri={juri}
      data-sudut={sudut}
    >
      {children}
    </td>
  )
}

function scoreTotalCellClass(
  sudut: 'merah' | 'biru',
  juri: number,
  winner: 'MERAH' | 'BIRU' | null,
  votersMerah: number[],
  votersBiru: number[],
  seri: { nomor_juri: number | string; pemenang?: string }[],
): string {
  const classes = new Set<string>(['js-tanding-display__nilai'])
  if (!winner) {
    classes.add('sisi-total')
    return [...classes].join(' ')
  }
  // Legacy first resets every total cell to `sisi-total`, then paints the
  // judges that voted for a side, then applies `hasil_seri` on top.
  if (sudut === 'merah' && votersMerah.includes(juri)) {
    classes.add('sisi-merah')
    classes.add('glow-img-danger')
  } else if (sudut === 'biru' && votersBiru.includes(juri)) {
    classes.add('sisi-biru')
    classes.add('glow-img-primary')
  } else {
    classes.add('sisi-total')
  }

  const seriEntry = seri.find((entry) => Number(entry.nomor_juri) === juri)
  if (seriEntry?.pemenang === 'merah' && sudut === 'merah') {
    classes.delete('sisi-total')
    classes.add('sisi-merah')
    classes.add('glow-img-danger')
  } else if (seriEntry?.pemenang === 'biru' && sudut === 'biru') {
    classes.delete('sisi-total')
    classes.add('sisi-biru')
    classes.add('glow-img-primary')
  }
  return [...classes].join(' ')
}

export function TandingDisplay() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomor = params.nomor ?? ''
  const screen = useTandingHalamanScreen(nomor, 'display')
  const data = screen.data?.data
  const pertandinganId = data?.pertandingan.id ?? null
  const initialPayload = (data?.initialPayload ?? null) as TandingPayloadWire | null
  const { match, applyPayload } = useMatchState(initialPayload, pertandinganId)

  // Round highlight: `data.ronde` on payloads, bare number on `kontrol-ronde`.
  const [ronde, setRonde] = useState<number>(initialPayload?.ronde ?? 1)
  useEffect(() => {
    if (match?.ronde !== undefined) setRonde(match.ronde)
  }, [match?.ronde])

  const timer = useTimer({ mode: 'tanding-countdown' })
  const applyTimerCommand = useTimerRemote(timer)

  const { emit } = usePertandinganSocket({
    type: 'tanding',
    name: 'Tanding Display',
    pertandinganId,
    enabled: Boolean(pertandinganId) && data?.forPrinted === false,
    onConnect: () => {
      if (pertandinganId !== null) emitGetDataPertandingan(emit, pertandinganId)
    },
    handlers: {
      'data-pertandingan': (payload) => applyPayload(payload),
      'kontrol-ronde': (next) => {
        if (typeof next === 'number') setRonde(next)
      },
      'timer-command': (command) => applyTimerCommand(command),
    },
  })

  if (screen.isPending) {
    return (
      <div className="container">
        <p className="mb-0">Memuat…</p>
      </div>
    )
  }

  if (screen.isError || !data) {
    return (
      <div className="container">
        <div className="alert alert-danger" role="alert">
          <div className="alert-message">
            Gagal memuat pertandingan.{' '}
            <button
              type="button"
              className="btn btn-sm btn-link p-0 align-baseline"
              onClick={() => void screen.refetch()}
              disabled={screen.isFetching}
            >
              {screen.isFetching ? 'Memuat…' : 'Coba lagi'}
            </button>
          </div>
          {screen.error instanceof Error ? <div className="small mt-1">{screen.error.message}</div> : null}
        </div>
      </div>
    )
  }

  const current = match ?? initialPayload
  const side = winnerSide(current)
  const judges = getJudges(current)
  const judgeList = [1, 2, 3, 4, 5].map((nomorJuri) => {
    const found = judges.find((judge) => judge.nomorJuri === nomorJuri)
    const penilaian: NilaiWire[] = found?.penilaian ?? []
    return { nomorJuri, penilaian, ringkasan: getRingkasanNilai(penilaian) }
  })

  const votersMerah = judgeList.filter((judge) => judge.ringkasan.merah === 1).map((judge) => judge.nomorJuri)
  const votersBiru = judgeList.filter((judge) => judge.ringkasan.biru === 1).map((judge) => judge.nomorJuri)
  const poinMerah = votersMerah.length
  const poinBiru = votersBiru.length
  const seri = parseHasilSeri(current?.hasil_seri)

  // Q4: once a winner exists the DB `skor_*` overwrite the vote counts.
  const displayedPoinMerah = side ? (current?.skor_merah ?? 0) : poinMerah
  const displayedPoinBiru = side ? (current?.skor_biru ?? 0) : poinBiru

  const merahPeserta = current?.merah ?? data.pertandingan.merah
  const biruPeserta = current?.biru ?? data.pertandingan.biru
  const merahNama = pesertaNama(merahPeserta)
  const biruNama = pesertaNama(biruPeserta)

  return (
    <div className="container" style={{ width: '100%', paddingTop: 0 }}>
      <style>{GLOW_STYLE}</style>
      <div className="row">
        <div className="col-xs-10 col-xs-offset-1">
          <div>
            <table className="table text-center table-borderless">
              <thead>
                <tr style={{ paddingLeft: '10%', paddingRight: '10%' }}>
                  <th rowSpan={1} colSpan={1} className="text-center" style={{ width: '20%', verticalAlign: 'middle' }}>
                    <img style={{ width: 150, height: 150 }} src={data.tournament.logo_1 ?? ''} alt="" />
                  </th>
                  <th className="text-center" style={{ width: '60%', fontSize: 50, verticalAlign: 'middle' }}>
                    <h1>{data.tournament.nama}</h1>
                    <h3>{current?.kelas?.nama ?? kelasNama(data.pertandingan)}</h3>
                  </th>
                  <th rowSpan={1} colSpan={1} className="text-center" style={{ width: '20%', verticalAlign: 'middle' }}>
                    <img style={{ width: 150, height: 150 }} src={data.tournament.logo_2 ?? ''} alt="" />
                  </th>
                </tr>
              </thead>
            </table>

            <table className="table text-center table-bordered">
              <thead>
                <tr>
                  <th
                    rowSpan={2}
                    colSpan={5}
                    className={`text-center sisi-merah display-name${side === 'MERAH' ? ' glow-img-danger' : ''}`}
                    data-indikator-merah="true"
                    style={{ width: '40%', ...(side === 'BIRU' ? { backgroundColor: 'dimgrey' } : {}) }}
                  >
                    <span style={{ fontSize: 30 }} className="js-tanding-display-merah-nama">
                      {side === 'MERAH' ? `${merahNama} (Pemenang)` : merahNama}
                    </span>
                    <br />
                    <span style={{ fontSize: 20 }} className="js-tanding-display-merah-kontingen">
                      {pesertaKontingen(merahPeserta)}
                    </span>
                  </th>
                  <th
                    rowSpan={2}
                    colSpan={1}
                    className="text-center js-tanding-display-poin-merah"
                    style={{ width: '5%', fontSize: 50, verticalAlign: 'middle' }}
                  >
                    {displayedPoinMerah}
                  </th>
                  <th
                    rowSpan={2}
                    colSpan={1}
                    className="text-center js-tanding-display-poin-biru"
                    style={{ width: '5%', fontSize: 50, verticalAlign: 'middle' }}
                  >
                    {displayedPoinBiru}
                  </th>
                  <th
                    rowSpan={2}
                    colSpan={5}
                    className={`text-center sisi-biru display-name${side === 'BIRU' ? ' glow-img-primary' : ''}`}
                    data-indikator-biru="true"
                    style={{ width: '40%', ...(side === 'MERAH' ? { backgroundColor: 'dimgrey' } : {}) }}
                  >
                    <span style={{ fontSize: 30 }} className="js-tanding-display-biru-nama">
                      {side === 'BIRU' ? `${biruNama} (Pemenang)` : biruNama}
                    </span>
                    <br />
                    <span style={{ fontSize: 20 }} className="js-tanding-display-biru-kontingen">
                      {pesertaKontingen(biruPeserta)}
                    </span>
                  </th>
                </tr>
              </thead>
            </table>

            <table className="table text-center table-bordered">
              <thead>
                <tr className="text-center" style={{ fontSize: 20, fontWeight: 'bold' }}>
                  <th colSpan={1} rowSpan={2} className="text-center bg-success" style={{ width: '5%', verticalAlign: 'middle' }}>
                    BABAK
                  </th>
                  {[1, 2, 3, 4, 5].map((nomorJuri) => (
                    <th key={nomorJuri} className="text-center" colSpan={2} style={{ width: '15%' }}>
                      JURI {nomorJuri}
                    </th>
                  ))}
                </tr>
                <tr style={{ fontSize: 20, fontWeight: 'bold' }}>
                  {[1, 2, 3, 4, 5].flatMap((nomorJuri) => [
                    <td
                      key={`${nomorJuri}-merah`}
                      data-indikator-merah="true"
                      data-juri={nomorJuri}
                      style={{ backgroundColor: 'red', color: 'white', width: '9%' }}
                    >
                      MERAH
                    </td>,
                    <td
                      key={`${nomorJuri}-biru`}
                      data-indikator-biru="true"
                      data-juri={nomorJuri}
                      style={{ color: '#ffffff', width: '9%' }}
                      className="bg-primary"
                    >
                      BIRU
                    </td>,
                  ])}
                </tr>
              </thead>
              <tbody>
                {TANDING_RONDE.map((round) => (
                  <tr key={round} style={{ fontSize: 40, fontWeight: 'bold' }}>
                    <td
                      className="js-tanding-display-ronde"
                      data-ronde={round}
                      style={
                        round === ronde
                          ? { backgroundColor: 'Green', color: 'white' }
                          : { backgroundColor: 'white', color: 'black' }
                      }
                    >
                      {round}
                    </td>
                    {judgeList.flatMap((judge) =>
                      TANDING_SUDUT.map((sudut) => (
                        <ScoreCell key={`${round}-${judge.nomorJuri}-${sudut}`} sudut={sudut} ronde={round} juri={judge.nomorJuri}>
                          {getTotal(judge.penilaian, sudut, round)}
                        </ScoreCell>
                      )),
                    )}
                  </tr>
                ))}
                <tr style={{ fontSize: 40, fontWeight: 'bold' }}>
                  <td>TOTAL</td>
                  {judgeList.flatMap((judge) =>
                    TANDING_SUDUT.map((sudut) => (
                      <td
                        key={`total-${judge.nomorJuri}-${sudut}`}
                        className={scoreTotalCellClass(
                          sudut,
                          judge.nomorJuri,
                          side,
                          votersMerah,
                          votersBiru,
                          seri,
                        )}
                        data-ronde="total"
                        data-juri={judge.nomorJuri}
                        data-sudut={sudut}
                      >
                        {getTotal(judge.penilaian, sudut)}
                      </td>
                    )),
                  )}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <div className="col-md-1 col-lg-1 col-sm-1" />
      </div>
      <div className="row">
        <div className="text-center">
          <div className="lead js-timer-clock text-center" style={{ fontSize: 80 }}>
            {timer.display}
          </div>
        </div>
      </div>
    </div>
  )
}
