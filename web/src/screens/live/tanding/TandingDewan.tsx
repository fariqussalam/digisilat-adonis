/**
 * `/turnamen/:tid/tanding/gelanggang/:n/dewan` — the printed dewan sheet.
 *
 * Port of `resources/views/tanding/dewan.edge` + `tanding-admin.js` (spec §3.2).
 * The markup is generated from the same loops the Edge template unrolls by hand,
 * so every legacy class and `data-*` selector survives
 * (`.printed-container-15`, `.tanding-admin`, `.js-nilai-pertandingan`,
 * `.js-pemenang__*`, `.js-dewan-tanding__save-pdf`, `.js-current-date`, …).
 *
 * Deliberate fixes from the spec: `null` / `{isBye:true}` participants render
 * `BYE`/`-` instead of crashing (Q3), the winner branch only fires for
 * `MERAH/BIRU` (Q1), and the dead `.js-pemenang__point` selector is dropped (Q8).
 */
import { useState } from 'react'
import { useParams } from '@tanstack/react-router'
import type { NilaiWire, TandingHalamanScreen, TandingPayloadWire } from '@shared/live'
import {
  TANDING_RONDE,
  TANDING_SUDUT,
  getNilai,
  getTotal,
  usePdfExport,
} from '../../../lib/live'
import { useLiveMatch } from '../../../lib/live/v2'
import { getJudges } from '../../../lib/live/match-state'
import { apiBase, useTid } from '../../../lib/tournament'
import { useTandingHalamanScreen } from '../../../lib/live/loader'
import {
  kelasNama,
  pesertaKontingen,
  pesertaNama,
  winnerPeserta,
  winnerSide,
} from './helpers'
import { LiveErrorAlert } from './LiveErrorAlert'
import { PengumumanPemenangModal } from './PengumumanPemenangModal'

function judgesOf(payload: TandingPayloadWire | null): Map<number, NilaiWire[]> {
  return new Map(getJudges(payload).map((judge) => [judge.nomorJuri, judge.penilaian]))
}

function DewanSheet({
  data,
  match,
  currentUrl,
}: {
  data: TandingHalamanScreen
  match: TandingPayloadWire | null
  currentUrl: string
}) {
  const judges = judgesOf(match)
  const penilaianOf = (nomorJuri: number): NilaiWire[] => judges.get(nomorJuri) ?? []
  const side = winnerSide(match)
  const winner = winnerPeserta(match)
  const [announcementOpen, setAnnouncementOpen] = useState(false)
  const exportPdf = usePdfExport(currentUrl)
  const tid = useTid()
  const nomorPartai = match?.nomor_partai ?? data.pertandingan.nomor_partai ?? ''
  const kelas = match?.kelas?.nama ?? kelasNama(data.pertandingan)

  return (
    <>
      <div className="container" id="container" style={{ width: '95%' }}>
        <div id="printed" className="printed-container-15 html-content">
          <div className="text-center row">
            <div className="col-sm-4">
              {data.tournament.logo_1 ? (
                <img style={{ width: 150, height: 150 }} src={data.tournament.logo_1} alt="" />
              ) : null}
            </div>
            <div className="col-sm-4">
              <h4>
                <b>
                  <span id="nama-turnamen" className="f-16">
                    {data.tournament.nama}
                  </span>
                  <br />
                  <span id="tempat-turnamen" className="f-16">
                    {data.tournament.tempat ?? ''}
                  </span>
                  <br />
                  <span id="waktu-turnamen" className="f-16">
                    {data.tournament.waktu ?? ''}
                  </span>
                </b>
              </h4>
            </div>
            <div className="col-sm-4">
              {data.tournament.logo_2 ? (
                <img style={{ width: 150, height: 150 }} src={data.tournament.logo_2} alt="" />
              ) : null}
            </div>
          </div>

          <div className="row">
            <div className="col-sm-5" />
            <div className="col-sm-4">
              <table>
                <tbody>
                  <tr>
                    <td>
                      <b>JENIS</b>
                    </td>
                    <td className="text-center">
                      <b>&nbsp;&nbsp;:&nbsp;</b>
                    </td>
                    <td className="text-center" style={{ fontSize: 15 }}>
                      Tanding
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <b>KELAS</b>
                    </td>
                    <td className="text-center">
                      <b>&nbsp;&nbsp;:</b>
                    </td>
                    <td className="js-data-pertandingan__kelas-gender">{kelas}</td>
                  </tr>
                  <tr>
                    <td>
                      <b>NOMOR PARTAI</b>
                    </td>
                    <td className="text-center">
                      <b>&nbsp;&nbsp;:</b>
                    </td>
                    <td className="js-data-pertandingan__nomor-partai">{nomorPartai}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="col-sm-3" />
          </div>

          <div className="row" style={{ marginTop: 5 }}>
            <div className="col-sm-4">
              <table>
                <tbody>
                  <tr>
                    <td style={{ color: 'white', backgroundColor: 'red' }}>
                      <b>PESILAT MERAH</b>
                    </td>
                    <td className="text-center p-r-5">
                      <b>&nbsp;&nbsp;:</b>
                    </td>
                    <td className="js-data-pertandingan__merah-nama">{pesertaNama(match?.merah)}</td>
                  </tr>
                  <tr>
                    <td style={{ color: 'white', backgroundColor: 'red' }}>
                      <b>KONTINGEN</b>
                    </td>
                    <td className="text-center p-r-5">
                      <b>&nbsp;&nbsp;:</b>
                    </td>
                    <td className="js-data-pertandingan__merah-kontingen">
                      {pesertaKontingen(match?.merah)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="col-sm-4" />
            <div className="col-sm-4">
              <table>
                <tbody>
                  <tr>
                    <td style={{ color: 'white', backgroundColor: 'blue' }}>
                      <b>PESILAT BIRU</b>
                    </td>
                    <td className="text-center p-r-5">
                      <b>&nbsp;&nbsp;:</b>
                    </td>
                    <td className="js-data-pertandingan__biru-nama">{pesertaNama(match?.biru)}</td>
                  </tr>
                  <tr>
                    <td style={{ color: 'white', backgroundColor: 'blue' }}>
                      <b>KONTINGEN</b>
                    </td>
                    <td className="text-center p-r-5">
                      <b>&nbsp;&nbsp;:</b>
                    </td>
                    <td className="js-data-pertandingan__biru-kontingen">
                      {pesertaKontingen(match?.biru)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div
            id="tabel"
            className="col-md-12"
            style={{
              overflowWrap: 'break-word',
              width: '100%',
              marginTop: 10,
              marginBottom: 30,
            }}
          >
            <table
              className="tanding-admin table table-bordered text-center"
              style={{ fontSize: 12, tableLayout: 'fixed' }}
            >
              <thead>
                <tr className="text-center" style={{ fontSize: 11 }}>
                  <th rowSpan={3} className="text-center f-10" style={{ verticalAlign: 'middle' }}>
                    JURI
                  </th>
                  <th colSpan={6} className="text-center">
                    Babak I
                  </th>
                  <th colSpan={6} className="text-center">
                    Babak II
                  </th>
                  <th colSpan={6} className="text-center">
                    Babak III
                  </th>
                </tr>
                <tr>
                  {TANDING_RONDE.map((ronde) =>
                    TANDING_SUDUT.map((sudut) => (
                      <th
                        key={`${ronde}-${sudut}`}
                        colSpan={3}
                        className="text-center"
                        style={sudut === 'merah' ? { backgroundColor: 'red', color: 'white' } : { backgroundColor: 'blue', color: 'white' }}
                      >
                        {sudut === 'merah' ? 'Merah' : 'Biru'}
                      </th>
                    )),
                  )}
                </tr>
                <tr style={{ fontSize: 10 }}>
                  {TANDING_RONDE.flatMap((ronde) =>
                    TANDING_SUDUT.flatMap((sudut) =>
                      ['Nilai', 'Jatuhan', 'Hukuman'].map((label) => (
                        <th key={`${ronde}-${sudut}-${label}`}>{label}</th>
                      )),
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {[1, 2, 3, 4, 5].map((nomorJuri) => {
                  const penilaian = penilaianOf(nomorJuri)
                  return (
                    <tr key={nomorJuri}>
                      <td className="text-center">{nomorJuri}</td>
                      {TANDING_RONDE.flatMap((ronde) =>
                        TANDING_SUDUT.flatMap((sudut) => {
                          const nilai = getNilai(penilaian, sudut, ronde)
                          return [
                            <td
                              key={`${ronde}-${sudut}-nilai`}
                              className="js-nilai-pertandingan"
                              data-tipe="nilai"
                              data-juri={nomorJuri}
                              data-ronde={ronde}
                              data-sudut={sudut}
                            >
                              {nilai.nilaiPoin.join(',')}
                            </td>,
                            <td
                              key={`${ronde}-${sudut}-jatuhan`}
                              className="js-nilai-pertandingan"
                              data-tipe="jatuhan"
                              data-juri={nomorJuri}
                              data-ronde={ronde}
                              data-sudut={sudut}
                            >
                              {nilai.jatuhan.join(',')}
                            </td>,
                            <td
                              key={`${ronde}-${sudut}-minus`}
                              className="js-nilai-pertandingan"
                              data-tipe="minus"
                              data-juri={nomorJuri}
                              data-ronde={ronde}
                              data-sudut={sudut}
                            >
                              {nilai.minus.join(',')}
                            </td>,
                          ]
                        }),
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>

            <h5>Total Penilaian</h5>
            <table
              className="tanding-admin table table-bordered text-center"
              style={{ fontSize: 12, tableLayout: 'fixed' }}
            >
              <thead>
                <tr className="text-center" style={{ fontSize: 11 }}>
                  <th rowSpan={3} className="text-center f-10" style={{ verticalAlign: 'middle' }}>
                    RONDE
                  </th>
                  {[1, 2, 3, 4, 5].map((nomorJuri) => (
                    <th key={nomorJuri} colSpan={2} className="text-center">
                      Juri {nomorJuri}
                    </th>
                  ))}
                </tr>
                <tr>
                  {[1, 2, 3, 4, 5].flatMap((nomorJuri) =>
                    TANDING_SUDUT.map((sudut) => (
                      <th
                        key={`${nomorJuri}-${sudut}`}
                        className="text-center"
                        style={sudut === 'merah' ? { backgroundColor: 'red', color: 'white' } : { backgroundColor: 'blue', color: 'white' }}
                      >
                        {sudut === 'merah' ? 'Merah' : 'Biru'}
                      </th>
                    )),
                  )}
                </tr>
              </thead>
              <tbody>
                {TANDING_RONDE.map((ronde) => (
                  <tr key={ronde}>
                    <td className="text-center">{ronde}</td>
                    {[1, 2, 3, 4, 5].flatMap((nomorJuri) =>
                      TANDING_SUDUT.map((sudut) => (
                        <td
                          key={`${nomorJuri}-${sudut}`}
                          className="js-nilai-pertandingan"
                          data-tipe="total"
                          data-juri={nomorJuri}
                          data-ronde={ronde}
                          data-sudut={sudut}
                        >
                          {getTotal(penilaianOf(nomorJuri), sudut, ronde)}
                        </td>
                      )),
                    )}
                  </tr>
                ))}
                <tr>
                  <td className="text-center">Total</td>
                  {[1, 2, 3, 4, 5].flatMap((nomorJuri) =>
                    TANDING_SUDUT.map((sudut) => (
                      <td
                        key={`${nomorJuri}-${sudut}`}
                        className="js-nilai-pertandingan"
                        data-tipe="total"
                        data-juri={nomorJuri}
                        data-ronde="total"
                        data-sudut={sudut}
                      >
                        {getTotal(penilaianOf(nomorJuri), sudut)}
                      </td>
                    )),
                  )}
                </tr>
              </tbody>
            </table>
          </div>

          <div className="row">
            <div className="col-md-4">
              <table>
                <tbody>
                  <tr>
                    <td>
                      <b>Tanggal/Waktu</b>
                    </td>
                    <td className="text-center p-r-5">
                      <b>&nbsp;&nbsp;: </b>
                    </td>
                    <td className="js-current-date">
                      <b>{side ? (match?.updated_at ?? '') : ''}</b>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="col-md-4">
              <h4 className="text-center">
                <b>PEMENANG</b>
              </h4>
              <table>
                <tbody>
                  <tr>
                    <td>
                      <b>SUDUT</b>
                    </td>
                    <td className="text-center p-r-5">
                      <b>&nbsp;&nbsp;:</b>
                    </td>
                    <td className="js-pemenang__sudut">{side === 'MERAH' ? 'Merah' : side === 'BIRU' ? 'Biru' : ''}</td>
                  </tr>
                  <tr>
                    <td>
                      <b>NAMA</b>
                    </td>
                    <td className="text-center p-r-5">
                      <b>&nbsp;&nbsp;:</b>
                    </td>
                    <td className="js-pemenang__nama">{winner ? pesertaNama(winner) : ''}</td>
                  </tr>
                  <tr>
                    <td>
                      <b>KONTINGEN</b>
                    </td>
                    <td className="text-center p-r-5">
                      <b>&nbsp;&nbsp;:</b>
                    </td>
                    <td className="js-pemenang__kontingen">{winner ? pesertaKontingen(winner) : ''}</td>
                  </tr>
                  <tr>
                    <td>
                      <b>JENIS KEMENANGAN</b>
                    </td>
                    <td className="text-center p-r-5">
                      <b>&nbsp;&nbsp;:</b>
                    </td>
                    <td className="js-pemenang__alasan">{side ? (match?.alasan_kemenangan ?? '-') : ''}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="row">
            <table
              className="table table-bordered table-condensed text-center"
              style={{ fontSize: 10, tableLayout: 'fixed', width: '100%', marginTop: 20 }}
            >
              <thead>
                <tr className="text-center" style={{ fontSize: 11 }}>
                  <th colSpan={5} className="text-center">
                    TANDA TANGAN
                  </th>
                </tr>
                <tr className="text-center" style={{ fontSize: 11 }}>
                  {[1, 2, 3, 4, 5].map((nomorJuri) => (
                    <th key={nomorJuri} rowSpan={1} className="text-center v-middle">
                      JURI {nomorJuri}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="text-center" style={{ color: 'white' }}>
                    <br />
                    <br />
                    <br />
                  </td>
                  <td />
                  <td />
                  <td className="text-center" />
                  <td />
                </tr>
              </tbody>
            </table>
            <div className="col-md-offset-8 col-md-4 text-center">
              KETUA PERTANDINGAN
              <br />
              <br />
              <br />
              <br />
              ______________________________
            </div>
          </div>
        </div>

        {!data.forPrinted ? (
          <div className="row" style={{ marginTop: 30 }}>
            <div className="col-md-4">
              <button
                type="button"
                className="btn btn-success js-gelanggang__pengumuman-pemenang"
                style={{ margin: 5 }}
                id="admin_pertandingan_baru"
                data-pertandingan={data.pertandingan.id}
                data-url={`${apiBase(tid)}/live/tanding/announce`}
                onClick={() => setAnnouncementOpen(true)}
              >
                Pengumuman Pemenang
              </button>
              <button
                type="button"
                className="btn btn-white js-dewan-tanding__save-pdf"
                style={{ margin: 5 }}
                onClick={() => void exportPdf()}
              >
                Export to PDF
              </button>
            </div>
          </div>
        ) : null}
      </div>
      <PengumumanPemenangModal
        pertandinganId={data.pertandingan.id}
        currentUrl={currentUrl}
        open={announcementOpen}
        onClose={() => setAnnouncementOpen(false)}
      />
    </>
  )
}

/** Loader shell: dewan renders the sheet once the running match is resolved. */
export function TandingDewan() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomor = params.nomor ?? ''
  const screen = useTandingHalamanScreen(nomor, 'dewan')
  const data = screen.data?.data
  const pertandinganId = data?.pertandingan.id ?? null
  const initialPayload = (data?.initialPayload ?? null) as TandingPayloadWire | null
  // Realtime v2: the sheet is read-only. The server broadcasts every score,
  // round and winner change to the match room; there is no client refresh emit.
  const { payload, error, clearError } = useLiveMatch<TandingPayloadWire>({
    type: 'tanding',
    matchId: pertandinganId,
    role: 'dewan',
    // Print mode keeps the page idle for Chromium's networkidle2 (spec §2.6).
    enabled: Boolean(pertandinganId) && data?.forPrinted === false,
  })
  const current = payload ?? initialPayload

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

  return (
    <>
      <div className="container" style={{ width: '95%' }}>
        <LiveErrorAlert error={error} onDismiss={clearError} />
      </div>
      <DewanSheet data={data} match={current} currentUrl={data.currentUrl} />
    </>
  )
}
