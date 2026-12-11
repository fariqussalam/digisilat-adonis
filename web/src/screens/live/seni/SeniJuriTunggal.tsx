import { useEffect, useState } from 'react'
import {
  isTunggalReguJuri,
  nilaiJurus,
  totalNilaiHukuman,
  totalNilaiJurus,
  totalNilaiTunggalRegu,
} from './hooks'
import {
  ConfirmDisqualifiedModal,
  DisqualifiedModal,
  JuriNumberModal,
  LiveModal,
} from './parts'
import type { JuriSheetProps } from './types'

const JURUS = Array.from({ length: 14 }, (_, index) => index + 1)
const PENALTY_BUTTONS = [
  { kategori: 'keluar-garis', label: 'KG', waktu: false },
  { kategori: 'salah-pakaian', label: 'SP', waktu: false },
  { kategori: 'mengeluarkan-suara', label: 'MS', waktu: false },
  { kategori: 'senjata-lepas', label: 'SL', waktu: false },
  { kategori: 'w-5', label: 'W-5', waktu: true },
  { kategori: 'w-10', label: 'W-10', waktu: true },
] as const

/**
 * Tunggal judge pad, port of `tunggal/juri.edge` + `tunggal-juri.js`.
 *
 * Local guards preserved: one `salah-pakaian` and one time penalty per
 * performance (the server validates too, audit 04 B13/B14). The minus emits the
 * numeric jurus; kemantapan is a two-digit pad (`length < 2`); ENTER emits the
 * parsed integer. `FINISH` has no handler on tunggal (Q33), so the button is
 * rendered inert exactly like the legacy template.
 */
export function SeniJuriTunggal({
  pertandinganId,
  nomorJuri,
  juri,
  emit,
  onSelectJuri,
  onRequestData,
}: JuriSheetProps) {
  const data = juri && isTunggalReguJuri(juri) ? juri : null

  const [slotValue, setSlotValue] = useState(nomorJuri ?? 1)
  useEffect(() => {
    if (nomorJuri !== null) setSlotValue(nomorJuri)
  }, [nomorJuri])

  const [currentJurus, setCurrentJurus] = useState(1)
  const [kemantapanMode, setKemantapanMode] = useState(false)
  const [tempSkor, setTempSkor] = useState('')
  const [kemantapanDisplay, setKemantapanDisplay] = useState<number | null>(null)
  const [confirmDis, setConfirmDis] = useState(false)
  const [disOpen, setDisOpen] = useState(false)
  const [keteranganOpen, setKeteranganOpen] = useState(false)

  const disqualified = data?.diskualifikasi === true
  useEffect(() => {
    if (disqualified) setDisOpen(true)
  }, [disqualified])

  const hukuman = data?.hukuman ?? []
  const hasSalahPakaian = hukuman.some((entry) => entry.kategori === 'salah-pakaian')
  const hasTimePenalty = hukuman.some((entry) => entry.kategori === 'w-5' || entry.kategori === 'w-10')

  const kebenaran = data ? totalNilaiJurus(data) : 0
  const totalHukuman = data ? totalNilaiHukuman(data) : 0
  const total = data ? totalNilaiTunggalRegu(data) : 0
  const kemantapan = kemantapanDisplay ?? data?.kemantapan ?? 0

  function emitMinus(): void {
    if (nomorJuri === null) return
    emit('input-skor-pengurangan', {
      pertandinganId,
      nomorJuri,
      nilai: { nomorJurus: currentJurus, nilai: -1 },
    })
  }

  function emitPenalty(kategori: string, waktu: boolean): void {
    if (nomorJuri === null) return
    if (kategori === 'salah-pakaian' && hasSalahPakaian) return
    if (waktu && hasTimePenalty) return
    emit('input-skor-hukuman', {
      pertandinganId,
      nomorJuri,
      hukuman: { kategori, nilai: kategori === 'w-10' ? -10 : -5 },
    })
  }

  function penaltyText(kategori: string): string | number {
    if (kategori === 'salah-pakaian') return hasSalahPakaian ? 'Iya' : 'Tidak'
    if (kategori === 'faktor-waktu') {
      const entry = hukuman.find((item) => item.kategori === 'w-5' || item.kategori === 'w-10')
      return entry ? entry.nilai : 0
    }
    return hukuman.filter((entry) => entry.kategori === kategori).length
  }

  function pressDigit(value: number): void {
    if (!kemantapanMode) return
    const next = `${tempSkor}${value}`
    if (next.length > 2) return
    setTempSkor(next)
    setKemantapanDisplay(Number(next))
  }

  function enterKemantapan(): void {
    if (!kemantapanMode || tempSkor === '' || nomorJuri === null) return
    emit('input-skor-kemantapan', {
      pertandinganId,
      nomorJuri,
      nilai: Number.parseInt(tempSkor, 10),
    })
    setKemantapanDisplay(null)
  }

  function confirmDisqualify(): void {
    if (nomorJuri === null) return
    setConfirmDis(false)
    emit('set-diskualifikasi', { pertandinganId, nomorJuri })
    setDisOpen(true)
  }

  function clearPenalties(): void {
    if (nomorJuri === null) return
    emit('hapus-skor-hukuman', { pertandinganId, nomorJuri })
  }

  const jurusStyle = (jurus: number) =>
    currentJurus === jurus ? { backgroundColor: 'red', color: 'white' } : undefined
  const kemantapanStyle = kemantapanMode ? { backgroundColor: 'green', color: 'white' } : undefined

  return (
    <>
      <nav className="navbar navbar-fixed-top navbar-inverse">
        <div className="container">
          <div className="navbar-header">
            <button
              type="button"
              className="navbar-toggle collapsed"
              data-toggle="collapse"
              data-target="#navbar"
              aria-expanded="false"
              aria-controls="navbar"
            >
              <span className="sr-only">Toggle navigation</span>
              <span className="icon-bar"></span>
              <span className="icon-bar"></span>
              <span className="icon-bar"></span>
            </button>
            <a className="navbar-brand" style={{ color: 'white' }}>
              DigiSilat TGR | Tunggal
            </a>
          </div>
          <div id="navbar" className="collapse navbar-collapse">
            <ul className="nav navbar-nav"></ul>
          </div>
        </div>
      </nav>
      <div className="container" style={{ width: '100%' }}>
        <div className="starter-template">
          <div className="row">
            <div className="col-xs-12">
              <div className="table-responsive">
                <table className="table table-bordered table-condensed text-center">
                  <thead>
                    <tr className="text-center">
                      {JURUS.slice(0, 7).map((jurus) => (
                        <th
                          key={jurus}
                          className="text-center js-tunggal-juri__display-jurus"
                          data-jurus={jurus}
                          style={jurusStyle(jurus)}
                        >
                          Jurus {jurus}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      {JURUS.slice(0, 7).map((jurus) => (
                        <td
                          key={jurus}
                          className="js-tunggal-juri__skor-jurus"
                          data-jurus={jurus}
                          style={jurusStyle(jurus)}
                        >
                          {data ? nilaiJurus(data, jurus) : 0}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                  <thead>
                    <tr className="text-center">
                      {JURUS.slice(7).map((jurus) => (
                        <th
                          key={jurus}
                          className="text-center js-tunggal-juri__display-jurus"
                          data-jurus={jurus}
                          style={jurusStyle(jurus)}
                        >
                          Jurus {jurus}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      {JURUS.slice(7).map((jurus) => (
                        <td
                          key={jurus}
                          className="js-tunggal-juri__skor-jurus"
                          data-jurus={jurus}
                          style={jurusStyle(jurus)}
                        >
                          {data ? nilaiJurus(data, jurus) : 0}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="table-responsive">
                <div className="col-sm-2">
                  <table className="table table-bordered table-condensed text-center">
                    <thead>
                      <tr className="text-center">
                        <th className="text-center">Nilai Kebenaran</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="js-tunggal-juri__nilai-kebenaran">{kebenaran}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="col-sm-1">
                  <h3>+</h3>
                </div>
                <div className="col-sm-2">
                  <table className="table table-bordered table-condensed text-center">
                    <thead>
                      <tr className="text-center">
                        <th
                          className="text-center js-tunggal-juri__display-nilai-kemantapan"
                          style={kemantapanStyle}
                        >
                          Kemantapan (50-60)
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="js-tunggal-juri__nilai-kemantapan" style={kemantapanStyle}>
                          {kemantapan}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="col-sm-1">
                  <h3>-</h3>
                </div>
                <div className="col-sm-2">
                  <table className="table table-bordered table-condensed text-center">
                    <thead>
                      <tr className="text-center">
                        <th className="text-center">Hukuman</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="js-tunggal-juri__nilai-hukuman">{totalHukuman}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="col-sm-1">
                  <h3>=</h3>
                </div>
                <div className="col-sm-2">
                  <table className="table table-bordered table-condensed text-center">
                    <thead>
                      <tr className="text-center">
                        <th className="text-center">Nilai Jumlah</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="js-tunggal-juri__nilai-total">{total}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div style={{ marginTop: '-30px' }}>
          <div className="row">
            <div className="col-sm-1"></div>
            <div className="col-sm-10">
              <table className="table table-bordered text-center bg-primary">
                <thead>
                  <tr>
                    <th className="text-center">Nomor Juri</th>
                    <th colSpan={2} className="text-center">
                      Keluar Garis
                    </th>
                    <th colSpan={2} className="text-center">
                      Mengeluarkan Suara
                    </th>
                    <th colSpan={2} className="text-center">
                      Senjata Lepas
                    </th>
                    <th className="text-center">Salah Pakaian</th>
                    <th className="text-center">Faktor Waktu</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="js-tunggal-juri__nomor-juri">{nomorJuri ?? 1}</td>
                    <td
                      className="js-tunggal-juri__display-hukuman"
                      data-hukuman="keluar-garis"
                    >
                      {penaltyText('keluar-garis')}
                    </td>
                    <td>X -5</td>
                    <td
                      className="js-tunggal-juri__display-hukuman"
                      data-hukuman="mengeluarkan-suara"
                    >
                      {penaltyText('mengeluarkan-suara')}
                    </td>
                    <td>X -5</td>
                    <td
                      className="js-tunggal-juri__display-hukuman"
                      data-hukuman="senjata-lepas"
                    >
                      {penaltyText('senjata-lepas')}
                    </td>
                    <td>X -5</td>
                    <td
                      className="js-tunggal-juri__display-hukuman"
                      data-hukuman="salah-pakaian"
                    >
                      {penaltyText('salah-pakaian')}
                    </td>
                    <td
                      className="js-tunggal-juri__display-hukuman"
                      data-hukuman="faktor-waktu"
                    >
                      {penaltyText('faktor-waktu')}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="col-sm-1"></div>
          </div>
        </div>

        <div className="starter-template" style={{ padding: '20px' }}>
          <div className="row">
            {[1, 2, 3, 4].map((value) => (
              <div key={value} className="col-md-1 col-sm-1">
                <button
                  type="button"
                  data-value={value}
                  className="js-tunggal-juri__input btn btn-danger btn-lg btn-block"
                  style={{ fontSize: '25px' }}
                  onClick={() => pressDigit(value)}
                >
                  {value}
                </button>
              </div>
            ))}
            <div className="col-md-4 col-sm-4"></div>
            <div className="col-md-2 col-sm-2">
              <button
                type="button"
                className="js-tunggal-juri__minus btn btn-danger btn-block btn-lg"
                style={{ fontSize: '25px' }}
                onClick={emitMinus}
              >
                -
              </button>
            </div>
            <div className="col-md-2 col-sm-2">
              <button
                type="button"
                className="js-tunggal-juri__up-jurus btn btn-danger btn-block btn-lg"
                style={{ fontSize: '25px' }}
                onClick={() => setCurrentJurus((value) => (value >= 14 ? 1 : value + 1))}
              >
                -&gt; Jurus
              </button>
            </div>
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            {[5, 6, 7, 8].map((value) => (
              <div key={value} className="col-md-1 col-sm-1">
                <button
                  type="button"
                  data-value={value}
                  className="js-tunggal-juri__input btn btn-danger btn-block btn-lg"
                  style={{ fontSize: '25px' }}
                  onClick={() => pressDigit(value)}
                >
                  {value}
                </button>
              </div>
            ))}
            <div className="col-md-4 col-sm-4"></div>
            <div className="col-md-4 col-sm-4">
              <button
                type="button"
                className="js-tunggal-juri__input-kemantapan btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px', ...kemantapanStyle }}
                onClick={() => setKemantapanMode(true)}
              >
                N. KEMANTAPAN
              </button>
            </div>
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            {[9, 0].map((value) => (
              <div key={value} className="col-md-1 col-sm-1">
                <button
                  type="button"
                  data-value={value}
                  className="js-tunggal-juri__input btn btn-danger btn-block btn-lg"
                  style={{ fontSize: '25px' }}
                  onClick={() => pressDigit(value)}
                >
                  {value}
                </button>
              </div>
            ))}
            <div className="col-sm-1"></div>
            <div className="col-sm-1"></div>
            <div className="col-md-4 col-sm-4"></div>
            {PENALTY_BUTTONS.slice(0, 4).map((button) => (
              <div key={button.kategori} className="col-md-1 col-sm-1">
                <button
                  type="button"
                  data-hukuman={button.kategori}
                  className="js-tunggal-juri__input-hukuman btn btn-lg btn-danger"
                  style={{ fontSize: '25px' }}
                  onClick={() => emitPenalty(button.kategori, button.waktu)}
                >
                  {button.label}
                </button>
              </div>
            ))}
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            <div className="col-sm-2">
              <button
                type="button"
                className="js-tunggal-juri__input-enter btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px' }}
                onClick={enterKemantapan}
              >
                ENT
              </button>
            </div>
            <div className="col-sm-2">
              <button
                type="button"
                className="js-tunggal-juri__input-clear btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px' }}
                onClick={() => {
                  setTempSkor('')
                  setKemantapanDisplay(0)
                }}
              >
                CLR
              </button>
            </div>
            <div className="col-md-4 col-sm-4"></div>
            <div className="col-sm-2">
              <button
                type="button"
                className="js-tunggal-juri__input-dis btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px' }}
                onClick={() => setConfirmDis(true)}
              >
                DIS
              </button>
            </div>
            {PENALTY_BUTTONS.slice(4).map((button) => (
              <div key={button.kategori} className="col-sm-1">
                <button
                  type="button"
                  data-hukuman={button.kategori}
                  data-waktu="true"
                  className="js-tunggal-juri__input-hukuman btn btn-danger btn-lg"
                  style={{ fontSize: '25px' }}
                  onClick={() => emitPenalty(button.kategori, button.waktu)}
                >
                  {button.label}
                </button>
              </div>
            ))}
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            <div className="col-sm-2">
              <button
                type="button"
                className="js-tunggal-juri__finish btn btn-success btn-block"
                style={{ fontSize: '18px' }}
              >
                SELESAI
              </button>
            </div>
            <div className="col-sm-2">
              <button
                type="button"
                className="js-tunggal-juri__keterangan btn btn-info btn-block"
                style={{ fontSize: '18px', marginLeft: '10px' }}
                onClick={() => setKeteranganOpen(true)}
              >
                KETERANGAN
              </button>
            </div>
            <div className="col-md-4 col-sm-4"></div>
            <div className="col-sm-4">
              <button
                type="button"
                className="js-tunggal-juri__hapus-hukuman btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px' }}
                onClick={clearPenalties}
              >
                HAPUS HUKUMAN
              </button>
            </div>
          </div>
        </div>
      </div>

      <JuriNumberModal
        open={nomorJuri === null}
        selectClassName="js-tunggal-juri__select-nomor-juri"
        connectClassName="js-tunggal-juri__connect"
        value={slotValue}
        onChange={setSlotValue}
        onConnect={() => {
          onSelectJuri(slotValue)
          onRequestData()
        }}
      />

      <LiveModal
        id="modal1"
        open={keteranganOpen}
        title="Keterangan Tombol"
        onClose={() => setKeteranganOpen(false)}
      >
        <h4>- = Input Kesalahan Tiap Jurus</h4>
        <h4>Up Jurus = Pindah Ke Jurus Berikutnya</h4>
        <h4>KG = Input Hukuman Tiap Keluar Garis</h4>
        <h4>SP = Input Hukuman Salah Pakaian/Kostum/Senjata</h4>
        <h4>MS = Input Hukuman Tiap Mengeluarkan Suara</h4>
        <h4>N.KMN = Input Nilai Tiap Kemantapan</h4>
        <h4>DIS = Diskualifikasi</h4>
        <h4>w-5 = Input Hukuman Waktu -5</h4>
        <h4>w-10 = Input Hukuman Waktu -10</h4>
      </LiveModal>

      <ConfirmDisqualifiedModal
        open={confirmDis}
        onClose={() => setConfirmDis(false)}
        onConfirm={confirmDisqualify}
      />
      <DisqualifiedModal open={disOpen} onClose={() => setDisOpen(false)} />
    </>
  )
}
