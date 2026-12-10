/**
 * Realtime transport tests (P0.4) — mirrors the acceptance criteria:
 * room join from the legacy handshake, verbatim `timer-command` relay,
 * exact-room `refresh-pertandingan` fan-out, `kontrol-ronde` clamp, and
 * crash-free handling of unknown/dead events.
 *
 * References: docs/audit/05-realtime.md §1.1 (handshake), §2 (event catalogue),
 * §3 (room/broadcast semantics), §9 (machine-readable contract).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import {
  bootRealtime,
  connect,
  delay,
  expectNoEvent,
  once,
  waitForRoom,
  type ClientSocket,
  type RunningRealtime,
} from './helpers'

describe('realtime transport', () => {
  let rt: RunningRealtime

  beforeAll(() => {
    rt = bootRealtime()
  })

  afterAll(() => {
    rt.close()
  })

  async function roomSockets(room: string): Promise<Set<string> | undefined> {
    return rt.realtime.io.sockets.adapter.rooms.get(room)
  }

  describe('connection handshake (audit 05 §1.1)', () => {
    it('joins the legacy room `${type}-${pertandinganId}`', async () => {
      const socket = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      try {
        await waitForRoom(rt.realtime, 'tanding-13', socket.id!)
        expect(await roomSockets('tanding-13')).toBeInstanceOf(Set)
        expect(await roomSockets('tanding-13')).toContain(socket.id!)
      } finally {
        socket.close()
      }
    })

    it('keeps the legacy junk room when the query is missing', async () => {
      // legacy/start/socket.js:12 produced the literal "undefined-undefined".
      const socket = await connect(rt.url, {})
      try {
        await waitForRoom(rt.realtime, 'undefined-undefined', socket.id!)
      } finally {
        socket.close()
      }
    })

    it('works through the production polling -> websocket path', async () => {
      const socket = await connect(
        rt.url,
        { type: 'tunggal', pertandinganId: '5' },
        { transports: ['polling', 'websocket'] },
      )
      try {
        await waitForRoom(rt.realtime, 'tunggal-5', socket.id!)
      } finally {
        socket.close()
      }
    })
  })

  describe('timer-command verbatim relay (audit 05 §2)', () => {
    it('relays the exact object to every socket of the connection room', async () => {
      const sender = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      const listener = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      try {
        await waitForRoom(rt.realtime, 'tanding-13', sender.id!)
        await waitForRoom(rt.realtime, 'tanding-13', listener.id!)

        const payload = {
          command: 'START',
          countdown: 180,
          pertandinganId: 13,
          ronde: 1,
          durasi: 180,
        }
        const senderEcho = once<typeof payload>(sender, 'timer-command')
        const listenerEcho = once<typeof payload>(listener, 'timer-command')

        sender.emit('timer-command', payload)

        expect(await senderEcho).toEqual(payload)
        expect(await listenerEcho).toEqual(payload)
      } finally {
        sender.close()
        listener.close()
      }
    })

    it('uses the sender room when the timer payload carries no pertandinganId', async () => {
      // Production timers send only {command} / {countdown, command} (audit 05 §6.3).
      const sender = await connect(rt.url, { type: 'ganda', pertandinganId: '7' })
      const sameRoom = await connect(rt.url, { type: 'ganda', pertandinganId: '7' })
      const otherRoom = await connect(rt.url, { type: 'ganda', pertandinganId: '8' })
      try {
        await waitForRoom(rt.realtime, 'ganda-7', sender.id!)
        await waitForRoom(rt.realtime, 'ganda-7', sameRoom.id!)
        await waitForRoom(rt.realtime, 'ganda-8', otherRoom.id!)

        const payload = { command: 'stop' as const }
        const sameRoomEcho = once<typeof payload>(sameRoom, 'timer-command')
        const otherRoomEcho = expectNoEvent(otherRoom, 'timer-command')

        sender.emit('timer-command', payload)

        expect(await sameRoomEcho).toEqual(payload)
        await otherRoomEcho
      } finally {
        sender.close()
        sameRoom.close()
        otherRoom.close()
      }
    })

    it('derives the room from pertandinganId when the payload has one', async () => {
      // Fix for audit 05 §3.3: a stale tab must not paint its own room.
      const stale = await connect(rt.url, { type: 'tanding', pertandinganId: '9999' })
      const target = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      try {
        await waitForRoom(rt.realtime, 'tanding-9999', stale.id!)
        await waitForRoom(rt.realtime, 'tanding-13', target.id!)

        const payload = { pertandinganId: 13, command: 'set', countdown: 30 }
        const targetEcho = once<typeof payload>(target, 'timer-command')
        const staleEcho = expectNoEvent(stale, 'timer-command', 250)

        stale.emit('timer-command', payload)

        expect(await targetEcho).toEqual(payload)
        await staleEcho
      } finally {
        stale.close()
        target.close()
      }
    })
  })

  describe('kontrol-ronde (audit 05 §2, audit 03 §4.4)', () => {
    it('clamps the round to 1..3 and broadcasts a bare number', async () => {
      const sender = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      const observer = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      try {
        await waitForRoom(rt.realtime, 'tanding-13', sender.id!)
        await waitForRoom(rt.realtime, 'tanding-13', observer.id!)

        const above = once<number>(observer, 'kontrol-ronde')
        sender.emit('kontrol-ronde', { pertandinganId: 13, ronde: 9 })
        expect(await above).toBe(3)

        const below = once<number>(observer, 'kontrol-ronde')
        sender.emit('kontrol-ronde', { pertandinganId: 13, ronde: -2 })
        expect(await below).toBe(1)

        const valid = once<number>(observer, 'kontrol-ronde')
        sender.emit('kontrol-ronde', { pertandinganId: 13, ronde: 2 })
        expect(await valid).toBe(2)
      } finally {
        sender.close()
        observer.close()
      }
    })

    it('ignores ronde 0 like legacy (guard `if (!data.ronde) return`)', async () => {
      const sender = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      const observer = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      try {
        await waitForRoom(rt.realtime, 'tanding-13', sender.id!)
        await waitForRoom(rt.realtime, 'tanding-13', observer.id!)

        const none = expectNoEvent(observer, 'kontrol-ronde', 250)
        sender.emit('kontrol-ronde', { pertandinganId: 13, ronde: 0 })
        await none
      } finally {
        sender.close()
        observer.close()
      }
    })
  })

  describe('refresh-pertandingan (audit 05 §3.2 / REWRITE_PLAN §6 deviation 5)', () => {
    it('emits refresh to exactly the matching room ids, not by substring', async () => {
      // Listener rooms: tanding-13 and tunggal-13 match exactly; tanding-123 must not.
      const target = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      const seniTarget = await connect(rt.url, { type: 'tunggal', pertandinganId: '13' })
      const substringTrap = await connect(rt.url, { type: 'tanding', pertandinganId: '123' })
      const trigger = await connect(rt.url, { type: 'tanding', pertandinganId: '9999' })
      try {
        await waitForRoom(rt.realtime, 'tanding-13', target.id!)
        await waitForRoom(rt.realtime, 'tunggal-13', seniTarget.id!)
        await waitForRoom(rt.realtime, 'tanding-123', substringTrap.id!)
        await waitForRoom(rt.realtime, 'tanding-9999', trigger.id!)

        const targetRefresh = once(target, 'refresh')
        const seniRefresh = once(seniTarget, 'refresh')
        const trapRefresh = expectNoEvent(substringTrap, 'refresh', 300)

        // Legacy sends the bare id (digisilat-admin.js:609,633); here as a number.
        trigger.emit('refresh-pertandingan', 13)

        expect(await targetRefresh).toBeNull()
        expect(await seniRefresh).toBeNull()
        await trapRefresh
      } finally {
        target.close()
        seniTarget.close()
        substringTrap.close()
        trigger.close()
      }
    })

    it('accepts a string id and ignores an empty id', async () => {
      const target = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      const trigger = await connect(rt.url, { type: 'tanding', pertandinganId: '9999' })
      try {
        await waitForRoom(rt.realtime, 'tanding-13', target.id!)
        await waitForRoom(rt.realtime, 'tanding-9999', trigger.id!)

        const refresh = once(target, 'refresh')
        trigger.emit('refresh-pertandingan', '13')
        expect(await refresh).toBeNull()

        const none = expectNoEvent(target, 'refresh', 250)
        trigger.emit('refresh-pertandingan', '')
        await none
      } finally {
        target.close()
        trigger.close()
      }
    })
  })

  describe('protocol robustness', () => {
    it('never crashes on unknown or dead legacy events', async () => {
      const socket = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      const observer = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
      try {
        await waitForRoom(rt.realtime, 'tanding-13', socket.id!)
        await waitForRoom(rt.realtime, 'tanding-13', observer.id!)

        // Dead events the legacy bundle still emits (audit 05 §2/§10) plus junk.
        for (const event of [
          'koneksi-juri',
          'detilkoneksijuri',
          'pengumuman-pemenang',
          'refreshTunggal',
          'not-a-real-event',
        ]) {
          socket.emit(event, { nomorJuri: 1 })
        }

        // The server must still be alive and relay normal traffic.
        const echo = once(observer, 'timer-command')
        socket.emit('timer-command', { command: 'start' })
        expect(await echo).toEqual({ command: 'start' })
        await delay(20)
      } finally {
        socket.close()
        observer.close()
      }
    })
  })
})
