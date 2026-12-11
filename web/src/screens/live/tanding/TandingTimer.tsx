/**
 * `/tanding/gelanggang/:n/timer` — the round/timer control page.
 *
 * Port of `resources/views/tanding/timer.edge` + `tanding-timer.js` (spec §3.5).
 * The emit payloads are unchanged: `timer-command {command}` for
 * start/stop/reset (tanding `stop` carries **no** countdown), `{command:'set',
 * countdown}` for SET/presets, and `kontrol-ronde {pertandinganId, ronde}` for
 * the ±1 buttons (clamped 1..3 locally, re-clamped server-side).
 *
 * Deliberate small UX fix (spec §9.3): the clock is shown. Legacy had it
 * `display:none`, so the operator could not see the clock they were setting.
 * The `.js-timer-clock` class and 70px size are preserved.
 *
 * The page does not listen to `timer-command` (the sender echo is ignored,
 * Q34) and the dead `pengumuman-pemenang` handler is dropped (Q13).
 */
import { useEffect, useState } from 'react'
import { useParams } from '@tanstack/react-router'
import type { TandingPayloadWire } from '@shared/live'
import {
  emitGetDataPertandingan,
  emitKontrolRonde,
  emitTimerCommand,
  useMatchState,
  usePertandinganSocket,
  useTimer,
} from '../../../lib/live'
import { useTandingHalamanScreen } from '../../../lib/live/loader'

/** Preset buttons of `timer.edge:27-31` (data-time seconds). */
const PRESETS = [120, 60, 30, 10, 300]

export function TandingTimer() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomor = params.nomor ?? ''
  const screen = useTandingHalamanScreen(nomor, 'timer')
  const data = screen.data?.data
  const pertandinganId = data?.pertandingan.id ?? null
  const initialPayload = (data?.initialPayload ?? null) as TandingPayloadWire | null
  const { match, applyPayload } = useMatchState(initialPayload, pertandinganId)

  const [ronde, setRonde] = useState<number>(initialPayload?.ronde ?? 1)
  const [waktuTimer, setWaktuTimer] = useState('')
  const timer = useTimer({ mode: 'tanding-countdown' })

  useEffect(() => {
    if (match?.ronde !== undefined) setRonde(match.ronde)
  }, [match?.ronde])

  const { emit } = usePertandinganSocket({
    type: 'tanding',
    name: 'Tanding Timer',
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

  const emitSet = (seconds: number) => {
    timer.set(seconds)
    emitTimerCommand(emit, { countdown: seconds, command: 'set' })
  }

  const handleSetManual = () => {
    const parsed = Number.parseInt(waktuTimer, 10)
    emitSet(Number.isFinite(parsed) ? parsed : 0)
  }

  const handleStart = () => {
    timer.start()
    emitTimerCommand(emit, { command: 'start' })
  }

  const handleStop = () => {
    timer.stop()
    // Tanding `stop` carries no countdown (the display pauses from its own tick).
    emitTimerCommand(emit, { command: 'stop' })
  }

  const handleReset = () => {
    timer.reset()
    emitTimerCommand(emit, { command: 'reset' })
  }

  const modifyRonde = (angka: number) => {
    let next = ronde + angka
    if (next > 3) next = 3
    if (next < 1) next = 1
    setRonde(next)
    if (pertandinganId !== null) emitKontrolRonde(emit, pertandinganId, next)
  }

  return (
    <div className="container" style={{ marginTop: -30 }}>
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
