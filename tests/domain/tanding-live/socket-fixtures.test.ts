/**
 * Socket-fixture replays for the tanding scenarios
 * (`fixtures/legacy/socket/tanding-*.json`).
 *
 * The three DB-backed scenarios are replayed through the **domain** (the same
 * mutations the realtime handlers call) in capture order — `input-skor` was
 * captured after `kontrol-ronde`, so it observes `ronde = 2`. The two pure relay
 * scenarios (`timer-command`, `refresh-pertandingan`) are replayed against the
 * real Socket.IO transport, because they have no service by design.
 *
 * The authoritative end-to-end replay is `scripts/verify/socket-parity.ts`; this
 * suite pins the engine/transport halves so a regression is localised.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { openDatabase, type DatabaseHandle } from '../../../src/db/client'
import type { TandingPayload } from '../../../src/domain/payloads/tanding'
import {
  getTandingMatchData,
  inputSkor,
  kontrolRonde,
} from '../../../src/domain/tanding-live'
import { importSeedIntoTemp, socketFixture, type TempImport } from '../../db/helpers'
import {
  bootRealtime,
  connect,
  once,
  waitForRoom,
  type RunningRealtime,
} from '../../realtime/helpers'

interface SocketFixture<T = unknown> {
  query: Record<string, unknown>
  emit: { event: string; payload: T }
  receive: { event: string; payload: T }
}

function fixture<T = unknown>(name: string): SocketFixture<T> {
  return socketFixture(name) as SocketFixture<T>
}

/* ------------------------------------------------------------------------- */
/* Domain-backed scenarios                                                    */
/* ------------------------------------------------------------------------- */

describe('recorded tanding socket fixtures — domain replay order', () => {
  let imported: TempImport
  let handle: DatabaseHandle

  beforeAll(() => {
    imported = importSeedIntoTemp()
    handle = openDatabase(imported.dbFile)
  })

  afterAll(() => {
    handle.client.close()
    imported.close()
  })

  it('tanding-get-data: pristine payload equals the captured data-pertandingan', () => {
    const received = fixture<TandingPayload>('tanding-get-data').receive.payload
    expect(getTandingMatchData(13, handle.db)).toEqual(received)
  })

  it('tanding-kontrol-ronde: broadcasts the bare persisted round', () => {
    const scenario = fixture('tanding-kontrol-ronde')
    const emit = scenario.emit.payload as { pertandinganId: number; ronde: number }
    const round = kontrolRonde(emit.pertandinganId, emit.ronde, handle.db)
    expect(round).toBe(scenario.receive.payload as number)
    expect(getTandingMatchData(13, handle.db)!.ronde).toBe(2)
  })

  it('tanding-input-skor: appends the captured entry and re-emits the fresh payload', () => {
    const scenario = fixture<Record<string, unknown>>('tanding-input-skor')
    const emit = scenario.emit.payload as {
      pertandinganId: number
      nomorJuri: number
      nilai: { sudut: string; nilai: number; ronde: number }
    }
    const payload = inputSkor(emit.pertandinganId, emit.nomorJuri, emit.nilai, handle.db)
    expect(payload).not.toBeNull()

    // The capture harness masked the write timestamp; every other field is
    // byte-strict (the fixture includes the 5th entry without indikator/
    // nilaiString — the real client quirk).
    const observed = { ...payload, updated_at: '__CAPTURE_TIME__' }
    expect(observed as unknown).toEqual(scenario.receive.payload)
  })
})

/* ------------------------------------------------------------------------- */
/* Pure transport relays                                                      */
/* ------------------------------------------------------------------------- */

describe('recorded tanding socket fixtures — transport relays', () => {
  let realtime: RunningRealtime

  beforeAll(() => {
    realtime = bootRealtime()
  })

  afterAll(() => {
    realtime.close()
  })

  it('tanding-timer-command: verbatim echo to the room', async () => {
    const scenario = fixture('tanding-timer-command')
    const query = scenario.query as { type: string; pertandinganId: string }
    const socket = await connect(realtime.url, query)
    try {
      await waitForRoom(realtime.realtime, `tanding-${query.pertandinganId}`, socket.id!)
      const received = once(socket, scenario.receive.event)
      socket.emit(scenario.emit.event, scenario.emit.payload)
      expect(await received).toEqual(scenario.receive.payload)
    } finally {
      socket.close()
    }
  })

  it('tanding-refresh-pertandingan: exact room match fans refresh out', async () => {
    const scenario = fixture('tanding-refresh-pertandingan')
    const query = scenario.query as {
      listener: { type: string; pertandinganId: string }
      trigger: { type: string; pertandinganId: string }
    }
    const listener = await connect(realtime.url, query.listener)
    const trigger = await connect(realtime.url, query.trigger)
    try {
      await waitForRoom(
        realtime.realtime,
        `tanding-${query.listener.pertandinganId}`,
        listener.id!,
      )
      await waitForRoom(
        realtime.realtime,
        `tanding-${query.trigger.pertandinganId}`,
        trigger.id!,
      )
      const received = once(listener, scenario.receive.event)
      trigger.emit(scenario.emit.event, scenario.emit.payload)
      expect(await received).toBeNull()
    } finally {
      listener.close()
      trigger.close()
    }
  })
})
