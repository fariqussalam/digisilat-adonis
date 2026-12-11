import { useEffect, useState } from 'react'
import { hitungNilaiHukumanGanda, isGandaJuri, totalNilaiGanda } from './hooks'
import { ConfirmDisqualifiedModal, DisqualifiedModal, JuriNumberModal, LiveModal } from './parts'
import type { JuriSheetProps } from './types'

const STATE_LABELS = {
  'teknik-serang-bela': 'Teknik Serang Bela (60-80)',
  kekompakan: 'Nilai Kemantapan (50-60)',
  penghayatan: 'Nilai Pengahayatan (50-60)',
  hukuman: 'Nilai Hukuman',
  total: 'Jumlah',
} as const

const COUNTED_PENALTIES = [
  'keluar-garis',
  'senjata-jatuh',
  'senjata-tidak-jatuh',
  'senjata-diluar-arena',
  'senjata-tidak-sesuai',
] as const

type ComponentState = 'no-state' | 'teknik-serang-bela' | 'kekompakan' | 'penghayatan'

/**
 * Ganda judge pad, port of `ganda/juri.edge` + `ganda-juri.js`.
 *
 * The three components are typed into a selected state column and emitted on
 * ENT (`input-skor-ganda {nilai, kategoriNilai}`). Every penalty click emits
 * `input-skor-hukuman-ganda {kategori}`; the payload's positive counters drive
 * the display, so repeated events no longer need the legacy DOM bookkeeping.
 * `w-5`/`w-10` have no counter cell on this page (only the `faktor-waktu` label),
 * exactly like the frozen template.
 */
export function SeniJuriGanda({
  pertandinganId,
  nomorJuri,
  juri,
  emit,
  onSelectJuri,
  onRequestData,
}: JuriSheetProps) {
  const data = juri && isGandaJuri(juri) ? juri : null

  const [slotValue, setSlotValue] = useState(nomorJuri ?? 1)
  useEffect(() => {
    if (nomorJuri !== null) setSlotValue(nomorJuri)
  }, [nomorJuri])

  const [currentState, setCurrentState] = useState<ComponentState>('no-state')
  const [tempScore, setTempScore] = useState<Record<string, string>>({})
  const [confirmDis, setConfirmDis] = useState(false)
  const [disOpen, setDisOpen] = useState(false)
  const [keteranganOpen, setKeteranganOpen] = useState(false)

  const disqualified = data?.diskualifikasi === true
  useEffect(() => {
    if (disqualified) setDisOpen(true)
  }, [disqualified])

  // Legacy `renderHukuman` labels `faktor-waktu` with the first positive time
  // category it meets in payload order (w-5 before w-10); derive it, no shadow.
  const penaltyLabel: 'w-5' | 'w-10' | 0 =
    (data?.nilaiHukuman['w-5'] ?? 0) > 0
      ? 'w-5'
      : (data?.nilaiHukuman['w-10'] ?? 0) > 0
        ? 'w-10'
        : 0

  function componentValue(state: keyof typeof STATE_LABELS): number | string {
    if (!data) return 0
    if (state === 'teknik-serang-bela') return data.nilaiSerangBela
    if (state === 'kekompakan') return data.nilaiKemantapan
    if (state === 'penghayatan') return data.nilaiPenghayatan
    if (state === 'hukuman') return -hitungNilaiHukumanGanda(data)
    return totalNilaiGanda(data)
  }

  const typing = currentState !== 'no-state' && (tempScore[currentState]?.length ?? 0) > 0

  function displayedValue(state: keyof typeof STATE_LABELS): string | number {
    if (typing && state === currentState) return tempScore[currentState] ?? ''
    if (state === 'hukuman') return data ? -hitungNilaiHukumanGanda(data) : 0
    return componentValue(state)
  }

  function penaltyValue(kategori: string): string | number {
    if (kategori === 'faktor-waktu') return penaltyLabel
    return data?.nilaiHukuman[kategori] ?? 0
  }

  function pressDigit(value: number): void {
    if (currentState === 'no-state') return
    setTempScore((current) => ({
      ...current,
      [currentState]: `${current[currentState] ?? ''}${value}`,
    }))
  }

  function enterComponent(): void {
    if (nomorJuri === null || currentState === 'no-state') return
    const raw = tempScore[currentState] ?? ''
    if (raw === '') return
    const nilai = Number.parseInt(raw, 10)
    if (!Number.isFinite(nilai)) return
    emit('input-skor-ganda', {
      pertandinganId,
      nomorJuri,
      nilai,
      kategoriNilai: currentState,
    })
    setTempScore((current) => ({ ...current, [currentState]: '' }))
  }

  function emitPenalty(kategori: string): void {
    if (nomorJuri === null) return
    emit('input-skor-hukuman-ganda', { pertandinganId, nomorJuri, kategori })
  }

  function clearPenalties(): void {
    if (nomorJuri === null) return
    emit('hapus-skor-hukuman-ganda', { pertandinganId, nomorJuri })
  }

  function confirmDisqualify(): void {
    if (nomorJuri === null) return
    setConfirmDis(false)
    emit('set-diskualifikasi', { pertandinganId, nomorJuri })
    setDisOpen(true)
  }

  const highlight = (state: string) =>
    currentState === state ? { backgroundColor: 'red', color: 'white' } : undefined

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
              Digital Scoring TGR | Ganda
            </a>
          </div>
          <div id="navbar" className="collapse navbar-collapse">
            <ul className="nav navbar-nav"></ul>
          </div>
        </div>
      </nav>
      <div className="container" style={{ width: '100%' }}>
        <div className="starter-template">
          <div className="col-md-4"></div>
          <div className="col-md-4"></div>
          <div className="col-md-4">
            <button
              type="button"
              className="btn btn-success js-ganda-juri__finish"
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
        <div className="starter-template" style={{ marginTop: '-20px' }}>
          <div className="row">
            <div className="col-xs-12">
              <div className="table-responsive">
                <div className="col-sm-12">
                  <table
                    className="table table-bordered table-condensed text-center"
                    style={{ fontSize: '20px' }}
                  >
                    <thead>
                      <tr className="text-center">
                        <th
                          className="js-ganda-juri__display text-center"
                          data-tipe="teknik-serang-bela"
                          style={highlight('teknik-serang-bela')}
                        >
                          {STATE_LABELS['teknik-serang-bela']}
                        </th>
                        <th className="text-center"></th>
                        <th
                          className="js-ganda-juri__display text-center"
                          data-tipe="kekompakan"
                          style={highlight('kekompakan')}
                        >
                          {STATE_LABELS.kekompakan}
                        </th>
                        <th className="text-center"></th>
                        <th
                          className="js-ganda-juri__display text-center"
                          data-tipe="penghayatan"
                          style={highlight('penghayatan')}
                        >
                          {STATE_LABELS.penghayatan}
                        </th>
                        <th className="text-center"></th>
                        <th
                          className="js-ganda-juri__display text-center"
                          data-tipe="hukuman"
                          style={highlight('hukuman')}
                        >
                          {STATE_LABELS.hukuman}
                        </th>
                        <th className="text-center"></th>
                        <th
                          className="js-ganda-juri__display text-center"
                          data-tipe="total"
                          style={highlight('total')}
                        >
                          {STATE_LABELS.total}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        {(['teknik-serang-bela', 'kekompakan', 'penghayatan'] as const).flatMap(
                          (state) => [
                            <td
                              key={state}
                              className="js-ganda-juri__display-skor"
                              data-tipe={state}
                              style={highlight(state)}
                            >
                              {displayedValue(state)}
                            </td>,
                            <td key={`${state}-plus`}>+</td>,
                          ],
                        )}
                        <td
                          className="js-ganda-juri__display-skor"
                          data-tipe="hukuman"
                          style={highlight('hukuman')}
                        >
                          {displayedValue('hukuman')}
                        </td>
                        <td>=</td>
                        <td
                          className="js-ganda-juri__display-skor"
                          data-tipe="total"
                          style={highlight('total')}
                        >
                          {displayedValue('total')}
                        </td>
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
                      Senjata Jatuh Tidak Sesuai Deskripsi
                    </th>
                    <th colSpan={2} className="text-center">
                      Senjata Tidak Jatuh Sesuai Deskripsi
                    </th>
                    <th colSpan={2} className="text-center">
                      Senjata Jatuh Diluar Arena
                    </th>
                    <th className="text-center">Senjata Tidak Sesuai (Patah)</th>
                    <th className="text-center">Faktor Waktu</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="js-ganda-juri__nomor-juri">{nomorJuri ?? 1}</td>
                    {COUNTED_PENALTIES.map((kategori) => (
                      <PenaltyCells key={kategori} kategori={kategori} value={penaltyValue(kategori)} />
                    ))}
                    <td className="js-ganda-juri__nilai-hukuman" data-hukuman="faktor-waktu">
                      {penaltyValue('faktor-waktu')}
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
                  className="js-ganda-juri__input btn btn-danger btn-lg btn-block"
                  style={{ fontSize: '25px' }}
                  onClick={() => pressDigit(value)}
                >
                  {value}
                </button>
              </div>
            ))}
            <div className="col-sm-3"></div>
            <div className="col-sm-2">
              <button
                type="button"
                data-state="teknik-serang-bela"
                className="js-ganda-juri__set-state btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px', ...highlight('teknik-serang-bela') }}
                onClick={() => setCurrentState('teknik-serang-bela')}
              >
                N. TSB
              </button>
            </div>
            <div className="col-sm-2">
              <button
                type="button"
                data-state="kekompakan"
                className="js-ganda-juri__set-state btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px', ...highlight('kekompakan') }}
                onClick={() => setCurrentState('kekompakan')}
              >
                N. KMN
              </button>
            </div>
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            {[5, 6, 7, 8].map((value) => (
              <div key={value} className="col-md-1 col-sm-1">
                <button
                  type="button"
                  data-value={value}
                  className="js-ganda-juri__input btn btn-danger btn-block btn-lg"
                  style={{ fontSize: '25px' }}
                  onClick={() => pressDigit(value)}
                >
                  {value}
                </button>
              </div>
            ))}
            <div className="col-sm-3"></div>
            <div className="col-sm-2">
              <button
                type="button"
                data-state="penghayatan"
                className="js-ganda-juri__set-state btn btn-lg btn-danger btn-block"
                style={{ fontSize: '25px', ...highlight('penghayatan') }}
                onClick={() => setCurrentState('penghayatan')}
              >
                N. PGN
              </button>
            </div>
            <div className="col-md-1 col-sm-1">
              <button
                type="button"
                data-hukuman="keluar-garis"
                className="js-ganda-juri__input-hukuman btn btn-lg btn-danger"
                style={{ fontSize: '25px' }}
                onClick={() => emitPenalty('keluar-garis')}
              >
                KG
              </button>
            </div>
            <div className="col-md-1 col-sm-1">
              <button
                type="button"
                data-hukuman="senjata-jatuh"
                className="js-ganda-juri__input-hukuman btn btn-lg btn-danger"
                style={{ fontSize: '25px' }}
                onClick={() => emitPenalty('senjata-jatuh')}
              >
                SJ
              </button>
            </div>
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            {[9, 0].map((value) => (
              <div key={value} className="col-md-1 col-sm-1">
                <button
                  type="button"
                  data-value={value}
                  className="js-ganda-juri__input btn btn-danger btn-block btn-lg"
                  style={{ fontSize: '25px' }}
                  onClick={() => pressDigit(value)}
                >
                  {value}
                </button>
              </div>
            ))}
            <div className="col-md-1 col-sm-1" style={{ textAlign: 'center' }}>
              <button
                type="button"
                className="js-ganda-juri__input-enter btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px' }}
                onClick={enterComponent}
              >
                ENT
              </button>
            </div>
            <div className="col-md-1 col-sm-1">
              <button
                type="button"
                className="js-ganda-juri__input-clear btn btn-danger btn-lg btn-block"
                style={{ fontSize: '25px', textAlign: 'center' }}
                onClick={() =>
                  setTempScore((current) => ({
                    ...current,
                    ...(currentState === 'no-state' ? {} : { [currentState]: '' }),
                  }))
                }
              >
                CLR
              </button>
            </div>
            <div className="col-sm-3"></div>
            <div className="col-sm-2">
              <button
                type="button"
                data-hukuman="senjata-tidak-jatuh"
                className="js-ganda-juri__input-hukuman btn btn-danger btn-lg"
                style={{ fontSize: '25px' }}
                onClick={() => emitPenalty('senjata-tidak-jatuh')}
              >
                STJ
              </button>
            </div>
            <div className="col-sm-1" style={{ marginRight: '10px' }}>
              <button
                type="button"
                data-hukuman="senjata-tidak-sesuai"
                className="js-ganda-juri__input-hukuman btn btn-danger btn-lg"
                style={{ fontSize: '25px' }}
                onClick={() => emitPenalty('senjata-tidak-sesuai')}
              >
                STS
              </button>
            </div>
            <div className="col-sm-1">
              <button
                type="button"
                data-hukuman="senjata-diluar-arena"
                className="js-ganda-juri__input-hukuman btn btn-danger btn-lg"
                style={{ fontSize: '25px' }}
                onClick={() => emitPenalty('senjata-diluar-arena')}
              >
                SJDA
              </button>
            </div>
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            <div className="col-md-1 col-sm-1"></div>
            <div className="col-md-1 col-sm-1"></div>
            <div className="col-md-1 col-sm-1"></div>
            <div className="col-md-1 col-sm-1"></div>
            <div className="col-sm-3"></div>
            <div className="col-md-2 col-sm-2">
              <button
                type="button"
                id="vButtonDis"
                className="btn btn-danger btn-block btn-lg"
                style={{ fontSize: '25px' }}
                onClick={() => setConfirmDis(true)}
              >
                DIS
              </button>
            </div>
            <div className="col-sm-1">
              <button
                type="button"
                data-hukuman="w-5"
                data-waktu="true"
                className="js-ganda-juri__input-hukuman btn btn-danger btn-lg"
                style={{ fontSize: '25px' }}
                onClick={() => emitPenalty('w-5')}
              >
                W-5
              </button>
            </div>
            <div className="col-sm-1">
              <button
                type="button"
                data-hukuman="w-10"
                data-waktu="true"
                className="js-ganda-juri__input-hukuman btn btn-danger btn-lg"
                style={{ fontSize: '25px' }}
                onClick={() => emitPenalty('w-10')}
              >
                W-10
              </button>
            </div>
          </div>
          <div className="row" style={{ marginTop: '10px' }}>
            <div className="col-xs-4 col-xs-offset-7">
              <button
                type="button"
                className="js-ganda-juri__hapus-hukuman btn btn-danger btn-lg btn-block"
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
      >
        <h4>N. TSB = Input Nilai Teknik Serang Bela</h4>
        <h4>N. KMN = Input Nilai Kemantapan</h4>
        <h4>N. PGN = Input Nilai Penghayatan</h4>
        <h4>KG = Input Hukuman Setiap Keluar Garis</h4>
        <h4>SJ = Input Hukuman Senjata Jatuh Tidak Sesuai Deskripsi</h4>
        <h4>STJ = Input Hukuman Senjata Tidak Jatuh Sesuai Deskripsi</h4>
        <h4>STS = Input Hukuman Senjata Tidak Sesuai (Patah)</h4>
        <h4>SJDA = Input Hukuman Senjata Jatuh Diluar Arena</h4>
        <h4>DIS = Diskualifikasi</h4>
        <h4>W -5 = Waktu Minus 5</h4>
        <h4>W -10 = Waktu Minus 10</h4>
      </LiveModal>

      <JuriNumberModal
        open={nomorJuri === null}
        selectClassName="js-ganda-juri__select-nomor-juri"
        connectClassName="js-ganda-juri__connect"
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

function PenaltyCells({ kategori, value }: { kategori: string; value: string | number }) {
  return (
    <>
      <td className="js-ganda-juri__nilai-hukuman" data-hukuman={kategori}>
        {value}&nbsp;
      </td>
      <td>X -5</td>
    </>
  )
}
