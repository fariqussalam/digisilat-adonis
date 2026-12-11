import {
  anyDiskualifikasi,
  getJuri,
  isTunggalReguJuri,
  nilaiJurus,
  totalNilaiHukuman,
  totalNilaiJurus,
  totalNilaiTunggalRegu,
} from './hooks'
import { DewanActions, SignatureBlock, TournamentHead } from './parts'
import type { SeniJuriTunggalRegu } from '@shared/live-seni'
import type { DewanSheetProps } from './types'

const JURUS = Array.from({ length: 12 }, (_, index) => index + 1)
const JURI_LIST = [1, 2, 3, 4, 5]
const PENALTY_KEYS = [
  'keluar-garis',
  'salah-pakaian',
  'mengeluarkan-suara',
  'senjata-lepas',
  'w-5',
  'w-10',
] as const

/** Regu penalty cell derives the counter from the payload (fixes Q25). */
function penaltyCell(juri: SeniJuriTunggalRegu, kategori: string): number | string {
  const count = juri.hukuman.filter((entry) => entry.kategori === kategori).length
  if (kategori === 'w-5' || kategori === 'w-10') {
    if (count === 0) return 0
    const nilai = juri.hukuman.find((entry) => entry.kategori === kategori)?.nilai
    return nilai ?? (kategori === 'w-10' ? -10 : -5)
  }
  return count
}

/**
 * `seni.regu.dewan` — 12-jurus sheet with bare-class penalty cells.
 *
 * Regu differs from tunggal: `.nilai-kekompakan` is the juror `kemantapan`, the
 * penalty matrix uses bare classes (`keluar-garis`, …) and a single DIS blanks
 * the whole performance for all five judges (Q26/Q27). The legacy module
 * incremented counters from the DOM on every payload; this render always derives
 * them from `juri.hukuman`, so repeated broadcasts cannot inflate them.
 */
export function SeniDewanRegu({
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
  const disqualified = anyDiskualifikasi(payload)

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
      <div
        id="printed"
        className="printed-container-15"
        style={{ backgroundColor: 'white', marginLeft: '10px' }}
      >
        <TournamentHead tournament={tournament} withLogos={false} />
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
                    Beregu
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>POOL</b>
                  </td>
                  <td className="text-center">
                    <b>&nbsp;&nbsp;:&nbsp;</b>
                  </td>
                  <td id="pool" className="text-center" style={{ fontSize: '15px' }}>
                    <b>{pertandingan.nomor_pool ?? ''}</b>
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>NOMOR PENAMPIL</b>
                  </td>
                  <td className="text-center">
                    <b>&nbsp;&nbsp;:&nbsp;</b>
                  </td>
                  <td id="nomor-penampil" className="text-center" style={{ fontSize: '15px' }}>
                    <b>{pertandingan.nomor_penampil ?? ''}</b>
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
                </tr>
                <tr>
                  <td className="daftar-nama-pesilat">{pertandingan.pesilat?.nama ?? ''}</td>
                </tr>
                <tr>
                  <td>
                    <b>KONTINGEN</b>
                  </td>
                </tr>
                <tr>
                  <td id="kontingen" style={{ fontSize: '15px' }}>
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
                <th colSpan={12} className="text-center">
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
                const hidden = disqualified
                return (
                  <tr key={nomorJuri}>
                    <td className="text-center">{nomorJuri}</td>
                    {JURUS.map((jurus) => (
                      <td
                        key={jurus}
                        className="nilai-kebenaran"
                        data-juri={nomorJuri}
                        data-jurus={jurus}
                      >
                        {juri && !hidden ? nilaiJurus(juri, jurus) : ''}
                      </td>
                    ))}
                    <td className="nilai-kebenaran-total" data-juri={nomorJuri}>
                      {hidden ? 'DIS' : juri ? totalNilaiJurus(juri) : ''}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <h5 style={{ marginLeft: '30px' }}>Hukuman</h5>
          <table
            className="table table-bordered table-condensed text-center"
            style={{ fontSize: '10px', tableLayout: 'fixed', width: '100%' }}
          >
            <thead>
              <tr className="text-center" style={{ fontSize: '11px' }}>
                <th rowSpan={2} className="text-center" style={{ verticalAlign: 'middle' }}>
                  JURI
                </th>
                <th colSpan={6} className="text-center">
                  JENIS HUKUMAN
                </th>
                <th rowSpan={2} className="text-center">
                  TOTAL
                </th>
              </tr>
              <tr>
                <th className="text-center">Keluar Garis</th>
                <th className="text-center">Salah Pakaian</th>
                <th className="text-center">Mengeluarkan Suara</th>
                <th className="text-center">Senjata Lepas</th>
                <th className="text-center">W-5</th>
                <th className="text-center">W-10</th>
              </tr>
            </thead>
            <tbody>
              {JURI_LIST.map((nomorJuri) => {
                const juri = juriFor(nomorJuri)
                return (
                  <tr key={nomorJuri}>
                    <td className="text-center">{nomorJuri}</td>
                    {PENALTY_KEYS.map((kategori) => (
                      <td key={kategori} className={kategori} data-juri={nomorJuri}>
                        <span>{juri && !disqualified ? penaltyCell(juri, kategori) : 0}</span>
                        {kategori === 'w-5' || kategori === 'w-10' ? null : ' X -5 '}
                      </td>
                    ))}
                    <td className="nilai-hukuman" data-juri={nomorJuri}>
                      {disqualified ? 'DIS' : juri ? totalNilaiHukuman(juri) : ''}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <h5 style={{ marginLeft: '30px' }}>Nilai Kekompakan</h5>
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
                      className="text-center nilai-kekompakan"
                      data-juri={nomorJuri}
                    >
                      {disqualified ? 'DIS' : juri ? juri.kemantapan : 0}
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
                    className="text-center display-total"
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
                      className="text-center nilai-total"
                      data-juri={nomorJuri}
                      style={cellStyle(nomorJuri)}
                    >
                      {disqualified ? 'DIS' : juri ? totalNilaiTunggalRegu(juri) : 0}
                    </td>
                  )
                })}
              </tr>
            </tbody>
          </table>
        </div>

        <div className="row">
          <div className="col-md-4"></div>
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
                    <b>&nbsp;&nbsp;: </b>
                  </td>
                  <td className="total-nilai" style={{ fontSize: '15px' }}>
                    {skor ? skor.totalNilai : ''}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <SignatureBlock />
        <table style={{ fontSize: '15px' }}>
          <tbody>
            <tr>
              <td>
                <b>Tanggal / Waktu </b>
              </td>
              <td className="text-center">
                <b>&nbsp;&nbsp;: </b>
              </td>
              <td className="js-current-date">{skor ? (payload?.tanggal_pertandingan ?? '') : ''}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {!forPrinted ? <DewanActions onPublish={onPublish} onExportPdf={onExportPdf} /> : null}
    </div>
  )
}
