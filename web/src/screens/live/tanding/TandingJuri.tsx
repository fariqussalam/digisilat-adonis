/**
 * `/turnamen/:tid/tanding/gelanggang/:n/juri` — one judge's scoring pad.
 *
 * Port of `resources/views/tanding/juri.edge` + `tanding-juri.js` (spec §3.4).
 * All five judges share the match room; the page renders only its own
 * `data.dewanJuri[<slot>]` slice and never updates optimistically — the grid
 * repaints from the server broadcast (Q44).
 *
 * Realtime v2: the pad keeps the same wire values (`sudut`, `ronde`,
 * `indikator`, `nilai`, `nilaiString`) but sends them through
 * `actions.scoreAdd` / `actions.scoreRemove`. The `/live` token is role-scoped,
 * so the screen always connects with `role:'juri'` and the selected
 * `judgeNo` (the server binds `score:*` to it). The dead `koneksi-juri` emit is
 * dropped (Q14).
 */
import { useEffect, useState } from 'react'
import { useParams } from '@tanstack/react-router'
import type { Sudut, TandingPayloadWire } from '@shared/live'
import { TANDING_RONDE, getNilai, useJuriSlot } from '../../../lib/live'
import { useLiveMatch } from '../../../lib/live/v2'
import { useTandingHalamanScreen } from '../../../lib/live/loader'
import { LiveErrorAlert } from './LiveErrorAlert'
import { kelasNama, pesertaKontingen, pesertaNama } from './helpers'

interface PadButton {
  indikator: '+' | '-'
  sudut: Sudut
  /** Numeric score sent as `nilai` (jQuery `.data()` coerced these). */
  poin: number
  /** Plain scores send a number, combos keep their `"1+1"` string. */
  poinString?: number | string
  label: string
}

const COMBO_MERAH: PadButton[] = [
  { indikator: '+', sudut: 'merah', poin: 2, poinString: '1+1', label: '1+1' },
  { indikator: '+', sudut: 'merah', poin: 3, poinString: '1+2', label: '1+2' },
  { indikator: '+', sudut: 'merah', poin: 4, poinString: '1+3', label: '1+3' },
]
const COMBO_BIRU: PadButton[] = [
  { indikator: '+', sudut: 'biru', poin: 4, poinString: '1+3', label: '1+3' },
  { indikator: '+', sudut: 'biru', poin: 3, poinString: '1+2', label: '1+2' },
  { indikator: '+', sudut: 'biru', poin: 2, poinString: '1+1', label: '1+1' },
]
const MINUS_MERAH: PadButton[] = [
  { indikator: '-', sudut: 'merah', poin: -1, label: '-1' },
  { indikator: '-', sudut: 'merah', poin: -2, label: '-2' },
  { indikator: '-', sudut: 'merah', poin: -5, label: '-5' },
  { indikator: '-', sudut: 'merah', poin: -10, label: '-10' },
]
const MINUS_BIRU: PadButton[] = [
  { indikator: '-', sudut: 'biru', poin: -10, label: '-10' },
  { indikator: '-', sudut: 'biru', poin: -5, label: '-5' },
  { indikator: '-', sudut: 'biru', poin: -2, label: '-2' },
  { indikator: '-', sudut: 'biru', poin: -1, label: '-1' },
]

function nilaiStringOf(button: PadButton): number | string {
  return button.poinString ?? button.poin
}

export function TandingJuri() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomor = params.nomor ?? ''
  const screen = useTandingHalamanScreen(nomor, 'juri')
  const data = screen.data?.data
  const pertandinganId = data?.pertandingan.id ?? null
  const initialPayload = (data?.initialPayload ?? null) as TandingPayloadWire | null

  const { nomorJuri, select } = useJuriSlot(
    `tanding-juri-${String(pertandinganId ?? 'unknown')}`,
    data?.request_params.nomor_juri ?? null,
  )
  const [modalOpen, setModalOpen] = useState(nomorJuri === null)
  const [modalSelection, setModalSelection] = useState<string>('1')

  // The `/live` token binds `role:'juri'` + the selected `judgeNo`; scoring is
  // refused without it, so the connection starts once the judge slot exists.
  const judgeNo = nomorJuri === null ? undefined : Number(nomorJuri)
  const { payload, actions, error, clearError } = useLiveMatch<TandingPayloadWire>({
    type: 'tanding',
    matchId: pertandinganId,
    role: 'juri',
    judgeNo,
    enabled: Boolean(pertandinganId) && data?.forPrinted === false && judgeNo !== undefined,
  })
  // Server frames are the only live source; the loader payload paints first.
  const current = payload ?? initialPayload
  const ronde = current?.ronde ?? 1

  // A slot restored from `useJuriSlot` (query param / sessionStorage) closes the
  // number modal; switching slots later keeps the open modal untouched.
  useEffect(() => {
    if (nomorJuri !== null) setModalOpen(false)
  }, [nomorJuri])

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

  const penilaian =
    nomorJuri !== null ? (current?.dewanJuri?.[nomorJuri]?.penilaian ?? []) : []
  const merahPeserta = current?.merah ?? data.pertandingan.merah
  const biruPeserta = current?.biru ?? data.pertandingan.biru

  // No optimistic paint: the keypad only enqueues the mutation; the grid
  // repaints when the server broadcasts the new state (legacy Q44).
  const submitScore = (button: PadButton) => {
    if (pertandinganId === null || nomorJuri === null) return
    void actions.scoreAdd({
      round: ronde,
      side: button.sudut,
      indicator: button.indikator,
      points: button.poin,
      label: nilaiStringOf(button),
    })
  }

  const deleteScore = (sudut: Sudut) => {
    if (pertandinganId === null || nomorJuri === null) return
    void actions.scoreRemove({ round: ronde, side: sudut })
  }

  // Selecting a slot changes the hook identity (role stays 'juri', judgeNo
  // changes), which reconnects with the new token and re-syncs the full state.
  const confirmSlot = () => {
    select(modalSelection)
    setModalOpen(false)
  }

  return (
    <div className="container" style={{ width: '100%' }}>
      <LiveErrorAlert error={error} onDismiss={clearError} />
      <h2 style={{ marginTop: 5 }} className="text-center">
        JURI TANDING
      </h2>
      <h4 style={{ marginTop: 5 }} className="text-center">
        {data.tournament.nama} / {current?.kelas?.nama ?? kelasNama(data.pertandingan)}
      </h4>

      <div className="row">
        <div className="col-sm-1" />
        <div className="col-sm-3" style={{ marginLeft: 20 }}>
          <table className="table table-bordered">
            <thead>
              <th className="text-center" style={{ color: 'white', backgroundColor: 'green' }}>
                Nomor Juri
              </th>
              <th className="text-center" style={{ color: 'white', backgroundColor: 'green' }}>
                Nomor Ronde
              </th>
            </thead>
            <tbody>
              <tr className="text-center">
                <td id="remot_nomor_juri">{nomorJuri ?? '1'}</td>
                <td id="remot_ronde">{ronde}</td>
              </tr>
            </tbody>
          </table>
          {nomorJuri === null ? (
            <button type="button" className="btn btn-sm btn-info" onClick={() => setModalOpen(true)}>
              Pilih Nomor Juri
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-info"
              onClick={() => {
                setModalSelection(nomorJuri)
                setModalOpen(true)
              }}
            >
              Ganti Nomor Juri
            </button>
          )}
        </div>
        <div className="col-sm-2" />
        <div className="text-right col-sm-1" />
        <div className="col-sm-2 text-right" />
        <div className="col-sm-2 pull-right">
          <button
            type="button"
            className="btn btn-sm btn-success js-tanding-juri__finish"
            onClick={() => window.location.reload()}
          >
            <h5>FINISH</h5>
          </button>
        </div>
      </div>

      <div className="row">
        <div className="col-sm-2" />
        <div className="col-sm-2" />
        <div className="col-sm-2" />
      </div>
      <div className="row" style={{ marginBottom: 30 }}>
        <div className="text-center col-sm-1" />
        <div className="text-center col-sm-10" />
        <div className="text-center col-sm-1" />
      </div>

      <div className="row" style={{ marginTop: -30, wordWrap: 'break-word', overflowWrap: 'break-word' }}>
        <div className="col-sm-1" />
        <div className="col-sm-10">
          <div className="row">
            <div className="col-sm-7">
              <h4 style={{ fontSize: 15 }}>
                {pesertaNama(merahPeserta)} / {pesertaKontingen(merahPeserta)}
              </h4>
            </div>
            <div className="col-sm-5" style={{ marginLeft: -20 }}>
              <h4 style={{ fontSize: 15 }}>
                {pesertaNama(biruPeserta)} / {pesertaKontingen(biruPeserta)}
              </h4>
            </div>
          </div>

          <table className="table table-bordered" style={{ tableLayout: 'fixed', width: '100%' }}>
            <thead>
              <th className="text-center" style={{ color: 'white', backgroundColor: 'red' }}>
                Nilai
              </th>
              <th className="text-center" style={{ color: 'white', backgroundColor: 'red' }}>
                Hukuman
              </th>
              <th className="text-center" style={{ color: 'white', backgroundColor: 'red' }}>
                Total
              </th>
              <th className="text-center">Ronde</th>
              <th className="text-center" style={{ color: 'white', backgroundColor: 'blue' }}>
                Total
              </th>
              <th className="text-center" style={{ color: 'white', backgroundColor: 'blue' }}>
                Hukuman
              </th>
              <th className="text-center" style={{ color: 'white', backgroundColor: 'blue' }}>
                Nilai
              </th>
            </thead>
            <tbody>
              {TANDING_RONDE.map((round, index) => {
                const merah = getNilai(penilaian, 'merah', round)
                const biru = getNilai(penilaian, 'biru', round)
                return (
                  <tr key={round}>
                    <td
                      className="js-tanding-juri__nilai"
                      data-sudut="merah"
                      data-ronde={round}
                      data-indikator="poin"
                    >
                      {merah.poin.join(',')}
                    </td>
                    <td
                      className="js-tanding-juri__nilai"
                      data-sudut="merah"
                      data-ronde={round}
                      data-indikator="minus"
                    >
                      {merah.minus.join(',')}
                    </td>
                    <td
                      className="text-center js-tanding-juri__nilai"
                      data-sudut="merah"
                      data-ronde={round}
                      data-indikator="total"
                    >
                      {merah.totalRonde}
                    </td>
                    <td className="text-center">{['I', 'II', 'III'][index] ?? round}</td>
                    <td
                      className="text-center js-tanding-juri__nilai"
                      data-sudut="biru"
                      data-ronde={round}
                      data-indikator="total"
                    >
                      {biru.totalRonde}
                    </td>
                    <td
                      className="js-tanding-juri__nilai"
                      data-sudut="biru"
                      data-ronde={round}
                      data-indikator="minus"
                    >
                      {biru.minus.join(',')}
                    </td>
                    <td
                      className=" js-tanding-juri__nilai"
                      data-sudut="biru"
                      data-ronde={round}
                      data-indikator="poin"
                    >
                      {biru.poin.join(',')}
                    </td>
                  </tr>
                )
              })}
              <tr>
                <td className="text-center js-tanding-juri__nilai-total" data-sudut="merah" colSpan={3}>
                  {getNilai(penilaian, 'merah', 1).total}
                </td>
                <td className="text-center">Total</td>
                <td className="text-center js-tanding-juri__nilai-total" data-sudut="biru" colSpan={3}>
                  {getNilai(penilaian, 'biru', 1).total}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="col-sm-1" />
      </div>

      <div className="row" style={{ marginTop: 20 }}>
        <HiddenPadButton />
        {['1', '2', '3'].map((label, index) => (
          <div className="col-sm-1 text-center" key={`merah-plus-${label}`}>
            <button
              type="button"
              className="btn btn-danger btn-block btn-lg js-tanding-juri-tombol"
              data-indikator="plus"
              data-sudut="merah"
              data-poin={index + 1}
              style={{ fontSize: 25 }}
              onClick={() =>
                submitScore({ indikator: '+', sudut: 'merah', poin: index + 1, label })
              }
            >
              {label}
            </button>
          </div>
        ))}
        <div className="col-sm-1 text-center">
          <button
            type="button"
            className="btn btn-danger btn-block btn-lg"
            style={{ fontSize: 25, visibility: 'hidden' }}
          >
            0
          </button>
        </div>
        <div className="text-center col-sm-2">
          <button
            type="button"
            className="btn btn-info btn-block"
            style={{ fontSize: 15, visibility: 'hidden' }}
            id="vNext"
            hidden
          >
            NEXT
          </button>
        </div>
        <div className="col-sm-1 text-center">
          <button
            type="button"
            className="btn btn-block btn-lg btn-primary"
            style={{ fontSize: 25, visibility: 'hidden' }}
          >
            0
          </button>
        </div>
        {['3', '2', '1'].map((label, index) => {
          const poin = 3 - index
          return (
            <div className="col-sm-1 text-center" key={`biru-plus-${label}`}>
              <button
                type="button"
                className="btn btn-block btn-lg btn-primary js-tanding-juri-tombol"
                data-indikator="plus"
                data-sudut="biru"
                data-poin={poin}
                style={{ fontSize: 25 }}
                onClick={() => submitScore({ indikator: '+', sudut: 'biru', poin, label })}
              >
                {label}
              </button>
            </div>
          )
        })}
      </div>

      <div className="row" style={{ marginTop: 10 }}>
        <HiddenPadButton arrow />
        {COMBO_MERAH.map((button) => (
          <div className="col-sm-1 text-center" key={`merah-combo-${button.label}`}>
            <button
              type="button"
              className="btn btn-danger btn-lg js-tanding-juri-tombol"
              data-indikator="plus"
              data-sudut="merah"
              data-poin={button.poin}
              data-poin-string={button.poinString}
              style={{ fontSize: 25 }}
              onClick={() => submitScore(button)}
            >
              {button.label}
            </button>
          </div>
        ))}
        <div className="text-center col-sm-1">
          <button
            type="button"
            className="btn btn-danger btn-lg js-tanding-juri-tombol-hapus"
            data-sudut="merah"
            style={{ fontSize: 20 }}
            onClick={() => deleteScore('merah')}
          >
            Hapus
          </button>
        </div>
        <div className="text-center col-sm-2">
          <button
            type="button"
            className="btn btn-info btn-block"
            style={{ fontSize: 15, visibility: 'hidden' }}
            id="vBack"
          >
            BACK
          </button>
        </div>
        <div className="text-center col-sm-1">
          <button
            type="button"
            className="btn btn-lg btn-primary js-tanding-juri-tombol-hapus"
            data-sudut="biru"
            style={{ fontSize: 20, marginLeft: -10 }}
            onClick={() => deleteScore('biru')}
          >
            Hapus
          </button>
        </div>
        {COMBO_BIRU.map((button) => (
          <div className="col-sm-1 text-center" key={`biru-combo-${button.label}`}>
            <button
              type="button"
              className="btn btn-lg btn-primary js-tanding-juri-tombol"
              data-indikator="plus"
              data-sudut="biru"
              data-poin={button.poin}
              data-poin-string={button.poinString}
              style={{ fontSize: 25 }}
              onClick={() => submitScore(button)}
            >
              {button.label}
            </button>
          </div>
        ))}
        <HiddenPadButton arrow primary />
      </div>

      <div className="row" style={{ marginTop: 10 }}>
        <HiddenPadButton arrow />
        {MINUS_MERAH.map((button) => (
          <div className="col-sm-1 text-center" key={`merah-minus-${button.label}`}>
            <button
              type="button"
              className="btn btn-danger btn-block btn-lg js-tanding-juri-tombol"
              data-indikator="minus"
              data-sudut="merah"
              data-poin={button.poin}
              data-poin-string={button.poinString ?? button.poin}
              style={{ fontSize: 25 }}
              onClick={() => submitScore(button)}
            >
              {button.label}
            </button>
          </div>
        ))}
        <div className="text-center col-sm-2">
          <button
            type="button"
            className="btn btn-info btn-block"
            style={{ fontSize: 15, visibility: 'hidden' }}
            id="vBack"
          >
            BACK
          </button>
        </div>
        {MINUS_BIRU.map((button) => (
          <div className="text-center col-sm-1" key={`biru-minus-${button.label}`}>
            <button
              type="button"
              className="btn btn-lg btn-primary js-tanding-juri-tombol"
              data-indikator="minus"
              data-sudut="biru"
              data-poin={button.poin}
              data-poin-string={button.poinString ?? button.poin}
              style={{ fontSize: 25 }}
              onClick={() => submitScore(button)}
            >
              {button.label}
            </button>
          </div>
        ))}
        <HiddenPadButton arrow primary />
      </div>

      {modalOpen ? (
        <>
          <div className="modal-backdrop fade show" />
          <div
            className="modal fade pg-show-modal show"
            id="modalJuri"
            tabIndex={-1}
            role="dialog"
            aria-hidden="true"
            style={{ display: 'block' }}
            data-backdrop="true"
          >
            <div className="modal-dialog">
              <div className="modal-content">
                <div className="modal-header">
                  <button type="button" className="close" aria-hidden="true" onClick={() => setModalOpen(false)}>
                    ×
                  </button>
                  <h4 className="modal-title">Pilih Nomor Juri</h4>
                </div>
                <div className="modal-body">
                  <form name="form-juri">
                    <h5>Nomor Juri</h5>
                    <div className="form-group">
                      {['1', '2', '3', '4', '5'].map((slot) => (
                        <div className="radio tanding-juri-radio" key={slot}>
                          <label>
                            <input
                              type="radio"
                              name="nomor-juri"
                              value={slot}
                              checked={modalSelection === slot}
                              onChange={() => setModalSelection(slot)}
                            />
                            Juri {slot}
                          </label>
                        </div>
                      ))}
                    </div>
                  </form>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-default" onClick={() => setModalOpen(false)}>
                    Tutup
                  </button>
                  <button
                    type="button"
                    className="js-tanding-juri-modal-submit btn btn-success"
                    onClick={confirmSlot}
                  >
                    Mulai
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}

/** Legacy hidden filler button (invisible spacers keep the pad columns aligned). */
function HiddenPadButton({ arrow = false, primary = false }: { arrow?: boolean; primary?: boolean }) {
  return (
    <div className="col-sm-1 text-center">
      <button
        type="button"
        className={`btn ${primary ? 'btn-primary' : 'btn-danger'} btn-block btn-lg`}
        style={{ fontSize: 25, visibility: 'hidden' }}
      >
        {arrow ? <span className="glyphicon glyphicon-arrow-up" /> : '0'}
      </button>
    </div>
  )
}
