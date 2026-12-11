import { getJuri, isGandaJuri, nilaiHukumanGandaLabel, totalNilaiGanda } from './hooks'
import { DewanActions, SignatureBlock, TournamentHead } from './parts'
import type { SeniJuriGanda } from '@shared/live-seni'
import type { DewanSheetProps } from './types'

const JURI_LIST = [1, 2, 3, 4, 5]

const PENALTY_LABEL: Record<string, string> = {
  'keluar-garis': 'Keluar Garis',
  'senjata-jatuh': 'Senjata Jatuh Tidak Sesuai Deskirpsi',
  'senjata-tidak-jatuh': 'Senjata Tidak Jatuh Sesuai Deskirpsi',
  'senjata-diluar-arena': 'Senjata Jatuh Diluar Arena',
  'senjata-tidak-sesuai': 'Senjata Tidak Sesuai (Patah)',
  'w-5': 'W-5',
  'w-10': 'W-10',
}

const PENALTY_KEYS = [
  'keluar-garis',
  'senjata-jatuh',
  'senjata-tidak-jatuh',
  'senjata-diluar-arena',
  'senjata-tidak-sesuai',
  'w-5',
  'w-10',
] as const

/** Penalty cell: counter for the five manual types, `-5`/`-10` for time. */
function penaltyCell(juri: SeniJuriGanda, kategori: string): number {
  const count = juri.nilaiHukuman?.[kategori] ?? 0
  if (kategori === 'w-5' || kategori === 'w-10') {
    if (count === 0) return 0
    return kategori === 'w-10' ? -10 : -5
  }
  return count
}

/**
 * `seni.ganda.dewan` — three component tables + the seven penalty counters.
 *
 * Ganda penalties are stored as positive counters but rendered as `-5`/`-10`
 * /`"-"+sum` (Q23). DIS marks only the disqualified judge's cells (Q27). The
 * `w-5`/`w-10` `<span>` prints the value, not the count, like the legacy
 * `ganda-admin.js:16-77`.
 */
export function SeniDewanGanda({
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
    return juri && isGandaJuri(juri) ? juri : null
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

  const nama = payload?.pesilat?.nama ?? pertandingan.pesilat?.nama ?? ''
  const kontingen =
    payload?.pesilat?.kontingen?.nama ?? pertandingan.kontingen?.nama ?? ''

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
            <table className="f-15">
              <tbody>
                <tr>
                  <td>
                    <b>JENIS</b>
                  </td>
                  <td className="text-center">
                    <b>&nbsp;&nbsp;:&nbsp;</b>
                  </td>
                  <td className="text-center">Ganda</td>
                </tr>
                <tr>
                  <td>
                    <b>POOL</b>
                  </td>
                  <td className="text-center">
                    <b>&nbsp;&nbsp;:&nbsp;</b>
                  </td>
                  <td className="text-center js-data-pertandingan__pool">
                    {payload?.nomor_pool ?? pertandingan.nomor_pool ?? ''}
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>NOMOR PENAMPIL</b>
                  </td>
                  <td className="text-center">
                    <b>&nbsp;&nbsp;:&nbsp;</b>
                  </td>
                  <td className="text-center f-15 js-data-pertandingan__nomor-penampil">
                    {payload?.nomor_penampil ?? pertandingan.nomor_penampil ?? ''}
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
                  <td className="daftar-nama-pesilat">{nama}</td>
                </tr>
                <tr>
                  <td>
                    <b>KONTINGEN</b>
                  </td>
                </tr>
                <tr>
                  <td className="js-data-pertandingan__kontingen f-15">{kontingen}</td>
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
          <h5 style={{ marginLeft: '30px' }}>Teknik Serang Bela</h5>
          <ComponentRow
            className="js-nilai__nilai-serang-bela"
            pick={(juri) => juri.nilaiSerangBela}
            juriFor={juriFor}
          />
          <h5 style={{ marginLeft: '30px' }}>Nilai Kemantapan</h5>
          <ComponentRow
            className="js-nilai__nilai-kemantapan"
            pick={(juri) => juri.nilaiKemantapan}
            juriFor={juriFor}
          />
          <h5 style={{ marginLeft: '30px' }}>Nilai Penghayatan</h5>
          <ComponentRow
            className="js-nilai__nilai-penghayatan"
            pick={(juri) => juri.nilaiPenghayatan}
            juriFor={juriFor}
          />

          <h5 style={{ marginLeft: '30px' }}>Hukuman</h5>
          <table
            className="table table-bordered table-condensed text-center"
            style={{ fontSize: '10px', tableLayout: 'fixed', width: '100%' }}
          >
            <thead>
              <tr className="text-center" style={{ fontSize: '11px' }}>
                <th rowSpan={2} className="text-center v-middle">
                  JURI
                </th>
                <th colSpan={7} className="text-center">
                  JENIS HUKUMAN
                </th>
                <th rowSpan={2} className="text-center">
                  TOTAL
                </th>
              </tr>
              <tr>
                {PENALTY_KEYS.map((kategori) => (
                  <th key={kategori} className="text-center">
                    {PENALTY_LABEL[kategori]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {JURI_LIST.map((nomorJuri) => {
                const juri = juriFor(nomorJuri)
                const hidden = juri?.diskualifikasi === true
                return (
                  <tr key={nomorJuri}>
                    <td className="text-center">{nomorJuri}</td>
                    {PENALTY_KEYS.map((kategori) => (
                      <td
                        key={kategori}
                        className={`js-hukuman__${kategori}`}
                        data-juri={nomorJuri}
                      >
                        <span>{juri && !hidden ? penaltyCell(juri, kategori) : 0}</span>
                        {kategori === 'w-5' || kategori === 'w-10' ? null : ' X -5 '}
                      </td>
                    ))}
                    <td className="js-hukuman__nilai-hukuman" data-juri={nomorJuri}>
                      {hidden ? 'DIS' : juri ? nilaiHukumanGandaLabel(juri) : ''}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <h5 style={{ marginLeft: '30px' }}>Nilai Total</h5>
          <table
            className="table table-bordered text-center"
            style={{ fontSize: '10px', tableLayout: 'fixed', width: '100%' }}
          >
            <thead>
              <tr className="text-center f-13">
                {JURI_LIST.map((nomorJuri) => (
                  <th
                    key={nomorJuri}
                    className="text-center v-middle js-nilai__display-total"
                    data-juri={nomorJuri}
                  >
                    {headerLabel(nomorJuri)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="f-13">
                {JURI_LIST.map((nomorJuri) => {
                  const juri = juriFor(nomorJuri)
                  return (
                    <td
                      key={nomorJuri}
                      className="text-center v-middle js-nilai__nilai-total"
                      data-juri={nomorJuri}
                      style={cellStyle(nomorJuri)}
                    >
                      {juri?.diskualifikasi ? 'DIS' : juri ? totalNilaiGanda(juri) : 0}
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
                  <td id="total-nilai" style={{ fontSize: '15px' }}>
                    {skor ? skor.totalNilai : ''}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <SignatureBlock />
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

      {!forPrinted ? <DewanActions onPublish={onPublish} onExportPdf={onExportPdf} /> : null}
    </div>
  )
}

function ComponentRow({
  className,
  pick,
  juriFor,
}: {
  className: string
  pick: (juri: SeniJuriGanda) => number
  juriFor: (nomorJuri: number) => SeniJuriGanda | null
}) {
  return (
    <table
      className="table table-bordered text-center"
      style={{ fontSize: '10px', tableLayout: 'fixed', width: '100%' }}
    >
      <thead>
        <tr className="text-center f-13">
          {JURI_LIST.map((nomorJuri) => (
            <th key={nomorJuri} className="text-center v-middle">
              JURI {nomorJuri}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr className="f-13">
          {JURI_LIST.map((nomorJuri) => {
            const juri = juriFor(nomorJuri)
            return (
              <td key={nomorJuri} className={`text-center ${className}`} data-juri={nomorJuri}>
                {juri?.diskualifikasi ? 'DIS' : juri ? pick(juri) : 0}
              </td>
            )
          })}
        </tr>
      </tbody>
    </table>
  )
}
