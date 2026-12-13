import { useState } from 'react'
import { useParams } from '@tanstack/react-router'
import type { TandingPayloadWire } from '@shared/live'
import { useLiveMatch } from '../../../lib/live'
import { useTandingHalamanScreen } from '../../../lib/live/loader'
import { LiveErrorAlert } from './LiveErrorAlert'

const PRESETS = [120, 60, 30, 10, 300]

export function TandingTimer() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomor = params.nomor ?? ''
  const screen = useTandingHalamanScreen(nomor, 'timer')
  const data = screen.data?.data
  const pertandinganId = data?.pertandingan.id ?? null
  const initialPayload = (data?.initialPayload ?? null) as TandingPayloadWire | null

  const [waktuTimer, setWaktuTimer] = useState('')
  const { payload, timer, actions, error, clearError } = useLiveMatch<TandingPayloadWire>({
    type: 'tanding',
    matchId: pertandinganId,
    role: 'timer',
    enabled: Boolean(pertandinganId) && data?.forPrinted === false,
  })
  const current = payload ?? initialPayload
  const ronde = current?.ronde ?? 1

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

  const emitSet = (seconds: number) => {
    const safe = Number.isFinite(seconds) ? Math.floor(seconds) : 0
    void actions.timerSet({ seconds: Math.min(Math.max(safe, 0), 24 * 60 * 60) })
  }

  const handleSetManual = () => {
    const parsed = Number.parseInt(waktuTimer, 10)
    emitSet(Number.isFinite(parsed) ? parsed : 0)
  }

  const handleStart = () => {
    void actions.timerStart()
  }

  const handleStop = () => {
    void actions.timerStop()
  }

  const handleReset = () => {
    void actions.timerReset()
  }

  const modifyRonde = (angka: number) => {
    let next = ronde + angka
    if (next > 3) next = 3
    if (next < 1) next = 1
    // Server clamps/re-broadcasts; the page repaints from that frame.
    void actions.roundSet({ round: next })
  }

  return (
    <div className="container" style={{ marginTop: -30 }}>
      <LiveErrorAlert error={error} onDismiss={clearError} />
      <div className="page-header text-center">
        <h1>
          Kontrol Dan Timer Tanding
          <br />
        </h1>
      </div>
      <div className="page-header">
        <h3>
          Timer Tanding
          <br />
        </h3>
      </div>
      <div className="row">
        <div className="lead js-timer-clock text-center" style={{ fontSize: 70 }}>
          {timer.display}
        </div>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <div className="col-sm-offset-3 col-sm-2" style={{ paddingBottom: 15 }}>
          <button type="button" className="btn btn-lg btn-block btn-success js-timer-start" onClick={handleStart}>
            START
          </button>
        </div>
        <div className="col-sm-2" style={{ paddingBottom: 15 }}>
          <button type="button" className="btn btn-lg btn-block btn-warning js-timer-stop" onClick={handleStop}>
            PAUSE
          </button>
        </div>
        <div className="col-sm-2" style={{ paddingBottom: 15 }}>
          <button type="button" className="btn btn-lg btn-block btn-danger js-timer-reset" onClick={handleReset}>
            RESET
          </button>
        </div>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <div className="col-sm-offset-2 col-sm-8" style={{ paddingBottom: 15 }}>
          {PRESETS.map((seconds) => (
            <button
              key={seconds}
              type="button"
              className="btn btn-lg btn-default js-timer-add"
              data-time={seconds}
              onClick={() => emitSet(seconds)}
            >
              Set {seconds} Detik
            </button>
          ))}
        </div>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <div className="col-sm-2" />
        <div className="col-sm-2">
          <h4 className="text-center">
            SET MANUAL :<br />
          </h4>
        </div>
        <div className="col-sm-2" style={{ paddingBottom: 15 }}>
          <input
            name="waktu-timer"
            type="number"
            className="form-control input-lg"
            placeholder="waktu"
            max={3600}
            min={0}
            value={waktuTimer}
            onChange={(event) => setWaktuTimer(event.target.value)}
          />
        </div>
        <div className="col-sm-2" style={{ paddingBottom: 15 }}>
          <button type="button" className="btn btn-lg btn-block btn-primary js-timer-set" onClick={handleSetManual}>
            SET TIMER
          </button>
        </div>
      </div>
      <div className="page-header">
        <h3>
          Kontrol Ronde
          <br />
        </h3>
      </div>
      <div className="row">
        <div className="col-md-offset-4 col-md-4">
          <table className="table text-center">
            <thead>
              <tr>
                <th
                  className="text-center"
                  style={{ backgroundColor: 'green', color: 'white', fontSize: 22 }}
                >
                  RONDE
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td id="counterRonde" className="bg-success" style={{ fontSize: 24 }}>
                  {ronde}
                  <br />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div className="row">
        <div className="col-md-offset-4 col-md-4">
          <button
            type="button"
            className="btn btn-lg btn-block btn-warning js-tanding-kontrol__modify-ronde"
            data-angka="1"
            onClick={() => modifyRonde(1)}
          >
            Ronde Selanjutnya
          </button>
        </div>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <div className="col-md-offset-4 col-md-4">
          <button
            type="button"
            className="btn btn-lg btn-block btn-warning js-tanding-kontrol__modify-ronde"
            data-angka="-1"
            onClick={() => modifyRonde(-1)}
          >
            Ronde Sebelumnya
          </button>
        </div>
      </div>
    </div>
  )
}
