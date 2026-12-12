import { useState } from 'react'
import { useParams } from '@tanstack/react-router'
import { useSeniClock, useSeniHalamanQuery, useSeniSocket } from './hooks'
import { LiveModal, SeniError, SeniLiveAlert, SeniLoading } from './parts'

const TYPE_LABEL = { tunggal: 'Tunggal', ganda: 'Ganda', regu: 'Regu' } as const

/**
 * `/turnamen/:tid/seni/pool/:nomor/timer` — the operator clock for all three types.
 *
 * Port of `seni/{tunggal,ganda,regu}/timer.edge` + `*-timer.js`: count-**up**
 * clock, START/PAUSE, RESET behind the "Konfirmasi Reset" dialog. Only
 * `timer-command` is emitted and nothing is listened to; seni `stop` carries the
 * elapsed whole seconds (`{command:'stop', countdown: elapsed}`), unlike tanding.
 *
 * The clock stays hidden in the markup exactly like the legacy page
 * (`*.timer.edge:17`); showing it is a separate product decision (spec §9.3).
 */
export function SeniTimer() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomorPool = params.nomor ?? ''
  const query = useSeniHalamanQuery(nomorPool, 'timer', false)
  const page = query.data?.data
  const [confirmReset, setConfirmReset] = useState(false)

  const { emit, timer, error, clearError } = useSeniSocket({
    tipe: page?.tipe ?? 'tunggal',
    name: page ? `${TYPE_LABEL[page.tipe]} Timer` : 'Seni Timer',
    pertandinganId: page?.pertandingan.id ?? null,
    role: 'timer',
    enabled: Boolean(page),
    // The timer page emits only `timer-command`; it never asks for match data.
    requestData: false,
  })

  // Server-authoritative count-up clock (the markup stays hidden, as before).
  const clock = useSeniClock(0, timer)

  if (query.isPending) return <SeniLoading />
  if (query.isError || !page) {
    return (
      <SeniError
        message={
          query.error instanceof Error ? query.error.message : 'Data pertandingan tidak ditemukan.'
        }
      />
    )
  }

  const label = TYPE_LABEL[page.tipe]

  function handleStart() {
    clock.start()
    emit('timer-command', { command: 'start' })
  }

  function handlePause() {
    const elapsed = clock.pause()
    emit('timer-command', { command: 'stop', countdown: elapsed })
  }

  function handleReset() {
    setConfirmReset(false)
    clock.reset()
    emit('timer-command', { command: 'reset' })
  }

  return (
    <div className="container" style={{ marginTop: '-30px' }}>
      <SeniLiveAlert error={error} onDismiss={clearError} />
      <div className="page-header text-center">
        <h1>
          Kontrol Dan Timer {label}
          <br />
        </h1>
      </div>
      <div className="row">
        <div className="text-center">
          <button
            type="button"
            className="btn btn-lg btn-danger js-timer-reset"
            onClick={() => setConfirmReset(true)}
          >
            RESET
          </button>
        </div>
      </div>
      <div className="page-header">
        <h3>
          Timer {label}
          <br />
        </h3>
      </div>
      <div className="row">
        <div
          className="lead js-timer-clock text-center"
          style={{ fontSize: '70px', display: 'none' }}
          aria-hidden="true"
        >
          {clock.formatted}
        </div>
      </div>
      <div className="row" style={{ marginTop: '10px' }}>
        <div className="col-sm-offset-4 col-sm-2" style={{ paddingBottom: '15px' }}>
          <button
            type="button"
            className="btn btn-lg btn-block btn-success js-timer-start"
            onClick={handleStart}
          >
            START
          </button>
        </div>
        <div className="col-sm-2" style={{ paddingBottom: '15px' }}>
          <button
            type="button"
            className="btn btn-lg btn-block btn-warning js-timer-stop"
            onClick={handlePause}
          >
            PAUSE
          </button>
        </div>
      </div>

      <LiveModal
        id="konfirmReset"
        open={confirmReset}
        title="Konfirmasi Reset"
        onClose={() => setConfirmReset(false)}
        footer={
          <>
            <button type="button" className="btn btn-info" onClick={() => setConfirmReset(false)}>
              Batal
            </button>
            <button type="button" className="btn btn-danger" onClick={handleReset}>
              Reset
            </button>
          </>
        }
      >
        <p>Yakin Ingin Mereset Waktu ?</p>
      </LiveModal>
    </div>
  )
}
