import {
  getJuri,
  isTunggalReguJuri,
  nilaiJurus,
  totalNilaiHukuman,
  totalNilaiJurus,
  totalNilaiTunggalRegu,
} from './hooks'
import { DewanActions, SignatureBlock, TournamentHead } from './parts'
import type { DewanSheetProps } from './types'

const JURUS = Array.from({ length: 14 }, (_, index) => index + 1)
const JURI_LIST = [1, 2, 3, 4, 5]

/**
 * `seni.tunggal.dewan` — the printed 5 × 14 jurus sheet.
 *
 * Every number is a projection of the last `data-pertandingan-seni`; the
 * publish reveal (top red / bottom blue + `HASIL PENAMPILAN`) comes from
 * `skor_akhir` exactly like `tunggal-admin.js:16-97`. Tunggal has **no** DIS
 * rendering (audit 04 §3.7 / Q27), so no special branch here.
 */
export function SeniDewanTunggal({
  pertandingan,
  tournament,
  payload,
  forPrinted,
  onPublish,
  onExportPdf,
}: DewanSheetProps) {
  const skor = payload?.skor_akhir ?? null
  const top = skor?.juriTeratas.nomorJuri ?? null
  const bottom = skor?.juriTerendah.nomorJuri ?? null

  const juriFor = (nomorJuri: number) => {
    const juri = getJuri(payload, nomorJuri)
    return juri && isTunggalReguJuri(juri) ? juri : null
  }

  const cellStyle = (nomorJuri: number) => {
    if (top === nomorJuri) return { backgroundColor: 'red', color: 'white' }
    if (bottom === nomorJuri) return { backgroundColor: 'blue', color: 'white' }
    return undefined
  }

  const headerLabel = (nomorJuri: number) => {
    if (top === nomorJuri) return `JURI ${nomorJuri} (TERTINGGI)`
    if (bottom === nomorJuri) return `JURI ${nomorJuri} (TERENDAH)`
    return `JURI ${nomorJuri}`
  }

  return (
    <div className="container" id="container">
      <div id="printed" className="printed-container-15" style={{ backgroundColor: 'white' }}>
        <TournamentHead tournament={tournament} withLogos />
        <div className="row">
          <div className="col-sm-5"></div>
          <div className="col-sm-4">
            <table style={{ fontSize: '15px' }}>
              <tbody>
                <tr>
                  <td>
                    <b>JENIS</b>
                  </td>
                  <td className="text-center">
                    <b>&nbsp;&nbsp;:&nbsp;</b>
                  </td>
                  <td className="text-center" style={{ fontSize: '15px' }}>
                    Tunggal
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>POOL</b>
                  </td>
                  <td className="text-center">
                    <b>&nbsp;&nbsp;:&nbsp;</b>
                  </td>
                  <td className="text-center js-admin-tunggal__pool" style={{ fontSize: '15px' }}>
                    {pertandingan.nomor_pool ?? ''}
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>NOMOR PENAMPIL</b>
                  </td>
                  <td className="text-center">
                    <b>&nbsp;&nbsp;:&nbsp;</b>
                  </td>
                  <td
                    className="text-center js-admin-tunggal__nomor-penampil"
                    style={{ fontSize: '15px' }}
                  >
                    {pertandingan.nomor_penampil ?? ''}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="col-sm-3"></div>
        </div>
        <div className="row" style={{ marginTop: '5px' }}>
          <div className="col-sm-4">
            <table style={{ fontSize: '15px' }}>
              <tbody>
                <tr>
                  <td>
                    <b>NAMA PESILAT</b>
                  </td>
                  <td className="text-center">
                    <b>&nbsp;&nbsp;:&nbsp;</b>
                  </td>
                  <td style={{ fontSize: '15px' }} className="js-admin-tunggal__nama-penampil">
                    {pertandingan.pesilat?.nama ?? ''}
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>KONTINGEN</b>
                  </td>
                  <td className="text-center">
                    <b>&nbsp;&nbsp;:&nbsp;</b>
                  </td>
                  <td style={{ fontSize: '15px' }} className="js-admin-tunggal__kontingen">
                    {pertandingan.kontingen?.nama ?? ''}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="col-sm-4"></div>
          <div className="col-sm-4"></div>
        </div>

        <div
          className="row"
          style={{
            wordWrap: 'break-word',
            overflowWrap: 'break-word',
            width: '100%',
            marginTop: '10px',
            marginBottom: '30px',
          }}
        >
          <h5 style={{ marginLeft: '30px' }}>Nilai Kebenaran</h5>
          <table
            className="table table-bordered table-condensed text-center"
            style={{ fontSize: '16px', tableLayout: 'fixed', width: '100%' }}
          >
            <thead>
              <tr className="text-center" style={{ fontSize: '13px' }}>
                <th rowSpan={2} className="text-center" style={{ verticalAlign: 'middle' }}>
                  JURI
                </th>
                <th colSpan={14} className="text-center">
                  JURUS
                </th>
                <th rowSpan={2} className="text-center">
                  TOTAL
                </th>
              </tr>
              <tr>
                {JURUS.map((jurus) => (
                  <th key={jurus} className="text-center">
                    {jurus}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {JURI_LIST.map((nomorJuri) => {
                const juri = juriFor(nomorJuri)
                return (
                  <tr key={nomorJuri}>
                    <td className="text-center">{nomorJuri}</td>
                    {JURUS.map((jurus) => (
                      <td
                        key={jurus}
                        className="js-tunggal-admin__nilai"
                        data-juri={nomorJuri}
                        data-jurus={jurus}
                      >
                        {juri ? nilaiJurus(juri, jurus) : ''}
                      </td>
                    ))}
                    <td
                      className="js-tunggal-admin__nilai"
                      data-juri={nomorJuri}
                      data-jurus="total"
                    >
                      {juri ? totalNilaiJurus(juri) : ''}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <h5 style={{ marginLeft: '30px' }}>Hukuman</h5>
          <table
            className="table table-bordered text-center"
            style={{ fontSize: '10px', tableLayout: 'fixed', width: '100%' }}
          >
            <thead>
              <tr className="text-center" style={{ fontSize: '16px' }}>
                {JURI_LIST.map((nomorJuri) => (
                  <th key={nomorJuri} className="text-center" style={{ verticalAlign: 'middle' }}>
                    JURI {nomorJuri}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr style={{ fontSize: '16px' }}>
                {JURI_LIST.map((nomorJuri) => {
                  const juri = juriFor(nomorJuri)
                  return (
                    <td
                      key={nomorJuri}
                      className="text-center js-tunggal-admin__hukuman"
                      data-juri={nomorJuri}
                    >
                      {juri ? totalNilaiHukuman(juri) : 0}
                    </td>
                  )
                })}
              </tr>
            </tbody>
          </table>

          <h5 style={{ marginLeft: '30px' }}>Nilai Kemantapan</h5>
          <table
            className="table table-bordered text-center"
            style={{ fontSize: '10px', tableLayout: 'fixed', width: '100%' }}
          >
            <thead>
              <tr className="text-center" style={{ fontSize: '13px' }}>
                {JURI_LIST.map((nomorJuri) => (
                  <th key={nomorJuri} className="text-center" style={{ verticalAlign: 'middle' }}>
                    JURI {nomorJuri}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr style={{ fontSize: '13px' }}>
                {JURI_LIST.map((nomorJuri) => {
                  const juri = juriFor(nomorJuri)
                  return (
                    <td
                      key={nomorJuri}
                      className="text-center js-tunggal-admin__kemantapan"
                      data-juri={nomorJuri}
                    >
                      {juri ? juri.kemantapan : 0}
                    </td>
                  )
                })}
              </tr>
            </tbody>
          </table>

          <h5 style={{ marginLeft: '30px' }}>Nilai Total</h5>
          <table
            className="table table-bordered text-center"
            style={{ fontSize: '10px', tableLayout: 'fixed', width: '100%' }}
          >
            <thead>
              <tr className="text-center" style={{ fontSize: '13px' }}>
                {JURI_LIST.map((nomorJuri) => (
                  <th
                    key={nomorJuri}
                    className="text-center js-tunggal-admin__display-nilai-total"
                    data-juri={nomorJuri}
                    style={{ verticalAlign: 'middle' }}
                  >
                    {headerLabel(nomorJuri)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr style={{ fontSize: '13px' }}>
                {JURI_LIST.map((nomorJuri) => {
                  const juri = juriFor(nomorJuri)
                  return (
                    <td
                      key={nomorJuri}
                      className="text-center js-tunggal-admin__nilai-total"
                      data-juri={nomorJuri}
                      style={cellStyle(nomorJuri)}
                    >
                      {juri ? totalNilaiTunggalRegu(juri) : 0}
                    </td>
                  )
                })}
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
                    <b>{skor ? ` ${payload?.tanggal_pertandingan ?? ''}` : ''}</b>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="col-md-4" style={{ marginTop: '-40px' }}>
            <h4>
              <b>HASIL PENAMPILAN</b>
            </h4>
            <table>
              <tbody>
                <tr>
                  <td>
                    <b>TOTAL NILAI</b>
                  </td>
                  <td className="text-center">
                    <b> &nbsp;: </b>
                  </td>
                  <td className="js-tunggal-admin__total-nilai" style={{ fontSize: '15px' }}>
                    {skor ? skor.totalNilai : ''}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <SignatureBlock />
      </div>

      {!forPrinted ? <DewanActions onPublish={onPublish} onExportPdf={onExportPdf} /> : null}
    </div>
  )
}
