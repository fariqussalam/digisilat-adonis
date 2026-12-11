import { useEffect, useState } from 'react'
import {
  isTunggalReguJuri,
  nilaiJurus,
  totalNilaiHukuman,
  totalNilaiJurus,
  totalNilaiTunggalRegu,
} from './hooks'
import { ConfirmDisqualifiedModal, DisqualifiedModal, JuriNumberModal, LiveModal } from './parts'
import type { JuriSheetProps } from './types'

const JURUS = Array.from({ length: 12 }, (_, index) => index + 1)
const PENALTY_BUTTONS = [
  { kategori: 'keluar-garis', label: 'KG', waktu: false },
  { kategori: 'salah-pakaian', label: 'SP', waktu: false },
  { kategori: 'mengeluarkan-suara', label: 'MS', waktu: false },
  { kategori: 'w-5', label: 'W-5', waktu: true },
  { kategori: 'w-10', label: 'W-10', waktu: true },
] as const

/**
 * Regu judge pad, port of `regu/juri.edge` + `regu-juri.js`.
 *
 * Differences from tunggal: 12 jurus (wrap 12→1, highlight green), the minus
 * emits `nomorJurus` as a **string**, the kekompakan pad has no two-digit cap,
 * and SELESAI reloads. The connect selector uses the corrected class
 * `js-regu-juri__select-nomor-juri` (Q31); the dead `detilkoneksijuri` emit is
 * not sent.
 */
export function SeniJuriRegu({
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
  const [kekompakanMode, setKekompakanMode] = useState(false)
  const [tempSkor, setTempSkor] = useState('')
  const [kekompakanDisplay, setKekompakanDisplay] = useState<number | null>(null)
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
  const kekompakan = kekompakanDisplay ?? data?.kemantapan ?? 0

  function emitMinus(): void {
    if (nomorJuri === null) return
    // Regu sends the jurus number as a string (legacy `regu-juri.js:312-317`).
    emit('input-skor-pengurangan', {
      pertandinganId,
      nomorJuri,
      nilai: { nomorJurus: String(currentJurus), nilai: -1 },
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
    if (!kekompakanMode) return
    const next = `${tempSkor}${value}`
    setTempSkor(next)
    setKekompakanDisplay(Number(next))
  }

  function enterKekompakan(): void {
    if (!kekompakanMode || tempSkor === '' || nomorJuri === null) return
    emit('input-skor-kemantapan', {
      pertandinganId,
      nomorJuri,
      nilai: Number.parseInt(tempSkor, 10),
    })
    setKekompakanDisplay(null)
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
    currentJurus === jurus ? { backgroundColor: 'green', color: 'white' } : undefined
  const kekompakanStyle = kekompakanMode ? { backgroundColor: 'green', color: 'white' } : undefined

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
              Digital Scoring TGR | Regu
            </a>
          </div>
          <div id="navbar" className="collapse navbar-collapse">
            <ul className="nav navbar-nav"></ul>
          </div>
        </div>
      </nav>
      <div className="container" style={{ width: '100%' }}>
        <div style={{ marginTop: '20px' }}>
          <div className="row">
            <div className="col-md-4"></div>
            <div className="col-md-4"></div>
            <div className="col-md-4">
              <button
                type="button"
                className="btn btn-success js-regu-juri__finish"
                style={{ fontSize: '18px' }}
                onClick={() => window.location.reload()}
              >
                SELESAI
              </button>
              <button
                type="button"
                className="btn btn-info"
                style={{ fontSize: '18px', marginLeft: '10px' }}
                onClick={() => setKeteranganOpen(true)}
              >
                KETERANGAN
              </button>
            </div>
          </div>
        </div>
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
                          className="js-regu-juri__display-jurus text-center"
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
                          className="js-regu-juri__skor-jurus"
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
                          className="js-regu-juri__display-jurus text-center"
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
                          className="js-regu-juri__skor-jurus"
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
                        <td className="js-regu-juri__nilai-kebenaran">{kebenaran}</td>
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
                          className="js-regu-juri__display-kekompakan text-center"
                          style={kekompakanStyle}
                        >
                          Kekompakan
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="js-regu-juri__nilai-kekompakan" style={kekompakanStyle}>
                          {kekompakan}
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
                        <td className="js-regu-juri__nilai-hukuman">{totalHukuman}</td>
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
                        <td className="js-regu-juri__nilai-total">{total}</td>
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
                      Mengeluarkan Suara Berlebihan
                    </th>
                    <th className="text-center">Salah Pakaian</th>
                    <th className="text-center">Faktor Waktu</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="js-regu-juri__nomor-juri">{nomorJuri ?? 1}</td>
                    <td className="js-regu-juri__hukuman" data-hukuman="keluar-garis">
                      {penaltyText('keluar-garis')}
                    </td>
                    <td>X -5</td>
                    <td className="js-regu-juri__hukuman" data-hukuman="mengeluarkan-suara">
                      {penaltyText('mengeluarkan-suara')}
                    </td>
                    <td>X -5</td>
                    <td className="js-regu-juri__hukuman" data-hukuman="salah-pakaian">
                      {penaltyText('salah-pakaian')}
                    </td>
                    <td className="js-regu-juri__hukuman" data-hukuman="faktor-waktu">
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
                  className="js-regu-juri__input btn btn-danger btn-lg btn-block"
                  style={{ fontSize: '25px' }}
                  onClick={() => pressDigit(value)}
                >
                  {value}
                </button>
              </div>
            ))}
            <div className="col-md-4 col-sm-4"></div>
            <div className="col-sm-2">
              <button
                type="button"
                className="js-regu-juri__input-minus btn btn-danger btn-lg btn-block"
                style={{ fontSize: '30px' }}
                onClick={emitMinus}
              >
                -
              </button>
            </div>
            <div className="col-sm-2">
              <button
                type="button"
                className="js-regu-juri__up-jurus btn btn-danger btn-lg btn-block"
                style={{ fontSize: '30px' }}
                onClick={() => setCurrentJurus((value) => (value >= 12 ? 1 : value + 1))}
              >
                <span>-&gt;</span> Jurus
              </button>
            </div>
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            {[5, 6, 7, 8].map((value) => (
              <div key={value} className="col-md-1 col-sm-1">
                <button
                  type="button"
                  data-value={value}
                  className="js-regu-juri__input btn btn-danger btn-block btn-lg"
                  style={{ fontSize: '25px' }}
                  onClick={() => pressDigit(value)}
                >
                  {value}
                </button>
              </div>
            ))}
            <div className="col-md-4 col-sm-4"></div>
            {PENALTY_BUTTONS.slice(0, 3).map((button) => (
              <div key={button.kategori} className="col-md-1 col-sm-1">
                <button
                  type="button"
                  data-hukuman={button.kategori}
                  className="js-regu-juri__input-hukuman btn btn-lg btn-danger"
                  style={{ fontSize: '25px' }}
                  onClick={() => emitPenalty(button.kategori, button.waktu)}
                >
                  {button.label}
                </button>
              </div>
            ))}
            <div className="col-md-1 col-sm-1"></div>
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            {[9, 0].map((value) => (
              <div key={value} className="col-md-1 col-sm-1">
                <button
                  type="button"
                  data-value={value}
                  className="js-regu-juri__input btn btn-danger btn-block btn-lg"
                  style={{ fontSize: '25px' }}
                  onClick={() => pressDigit(value)}
                >
                  {value}
                </button>
              </div>
            ))}
            <div className="col-md-1 col-sm-1">
              <button
                type="button"
                className="js-regu-juri__input-enter btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px' }}
                onClick={enterKekompakan}
              >
                ENT
              </button>
            </div>
            <div className="col-md-1 col-sm-1">
              <button
                type="button"
                className="js-regu-juri__input-clear btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px' }}
                onClick={() => {
                  setTempSkor('')
                  setKekompakanDisplay(0)
                }}
              >
                CLR
              </button>
            </div>
            <div className="col-md-4 col-sm-4"></div>
            <div className="col-md-2 col-sm-2">
              <button
                type="button"
                className="js-regu-juri__set-kekompakan btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px', ...kekompakanStyle }}
                onClick={() => setKekompakanMode(true)}
              >
                N. KMN
              </button>
            </div>
            <div className="col-sm-2 col-md-2">
              <button
                type="button"
                data-hukuman="w-5"
                data-waktu="true"
                className="js-regu-juri__input-hukuman btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px' }}
                onClick={() => emitPenalty('w-5', true)}
              >
                W-5
              </button>
            </div>
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            <div className="col-md-1 col-sm-1"></div>
            <div className="col-md-1 col-sm-1"></div>
            <div className="col-md-1 col-sm-1"></div>
            <div className="col-md-1 col-sm-1"></div>
            <div className="col-md-4 col-sm-4"></div>
            <div className="col-md-2 col-sm-2">
              <button
                type="button"
                className="js-regu-juri__input-dis btn btn-danger btn-block btn-lg"
                style={{ fontSize: '25px' }}
                onClick={() => setConfirmDis(true)}
              >
                DIS
              </button>
            </div>
            <div className="col-sm-2">
              <button
                type="button"
                data-waktu="true"
                data-hukuman="w-10"
                className="js-regu-juri__input-hukuman btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px' }}
                onClick={() => emitPenalty('w-10', true)}
              >
                W-10
              </button>
            </div>
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            <div className="col-xs-4 col-xs-offset-8">
              <button
                type="button"
                className="js-regu-juri__hapus-hukuman btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px' }}
                onClick={clearPenalties}
              >
                HAPUS HUKUMAN
              </button>
            </div>
          </div>
        </div>
      </div>

      <LiveModal
        id="modal1"
        open={keteranganOpen}
        title="Keterangan Tombol"
        onClose={() => setKeteranganOpen(false)}
        className="js-regu-juri__modal-keterangan"
      >
        <h4>- = Input Kesalahan Tiap Jurus</h4>
        <h4>Up Jurus = Pindah Ke Jurus Berikutnya</h4>
        <h4>KG = Input Hukuman Tiap Keluar Garis</h4>
        <h4>SP = Input Hukuman Salah Pakaian/Kostum/Senjata</h4>
        <h4>MS = Input Hukuman Tiap Mengeluarkan Suara Berlebihan</h4>
        <h4>N.KMN = Input Nilai Tiap Kekompakan</h4>
        <h4>DIS = Diskualifikasi</h4>
        <h4>w-5 = Input Hukuman Waktu -5</h4>
        <h4>w-10 = Input Hukuman Waktu -10</h4>
      </LiveModal>

      <JuriNumberModal
        open={nomorJuri === null}
        className="js-regu-juri__modal-awal"
        selectClassName="js-regu-juri__select-nomor-juri"
        connectClassName="js-regu-juri__connect"
        value={slotValue}
        onChange={setSlotValue}
        onConnect={() => {
          onSelectJuri(slotValue)
          onRequestData()
        }}
      />

      <ConfirmDisqualifiedModal
        open={confirmDis}
        onClose={() => setConfirmDis(false)}
        onConfirm={confirmDisqualify}
      />
      <DisqualifiedModal open={disOpen} onClose={() => setDisOpen(false)} />
    </>
  )
}
