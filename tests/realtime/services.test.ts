/**
 * P4/P5 service-seam tests: proves the realtime layer delegates each stateful
 * event to the registered {@link RealtimeServices} method, broadcasts the
 * returned payload to the **payload-derived** room (audit 05 §3.3 fix), suppresses
 * broadcasts on `null` (legacy `if (!latestData) return false` guards), and is a
 * safe no-op before any service is registered.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import {
  registerRealtimeServices,
  resetRealtimeServices,
} from '../../src/realtime/index'
import type { SeniPayload, TandingPayload } from '../../src/realtime/contract'
import {
  bootRealtime,
  connect,
  delay,
  expectNoEvent,
  once,
  waitForRoom,
  type RunningRealtime,
} from './helpers'

function tandingPayload(id: number, ronde = 1): TandingPayload {
  return {
    id,
    ronde,
    merah: null,
    biru: null,
    kelas: {
      id: 3,
      created_at: null,
      updated_at: null,
      nama: 'A Putra 1',
      tournament_id: 5,
    },
    nomor_partai: '1',
    dewanJuri: {
      '1': { nama: '', nomorJuri: 1, penilaian: [] },
      '2': { nama: '', nomorJuri: 2, penilaian: [] },
    },
    pemenang: '-',
  }
}

function seniPayload(id: number): SeniPayload {
  return {
    id,
    kategori: {
      id: 7,
      created_at: null,
      updated_at: null,
      nama: 'Tunggal Putri',
      tournament_id: 5,
      jenis: 'TUNGGAL',
    },
    pesilat: {
      id: 5,
      created_at: null,
      updated_at: null,
      kategori_seni_id: 7,
      kontingen_id: 5,
      tournament_id: 5,
      nama: 'Dikposa Rahmawati',
    },
    dewanJuri: {
      '1': {
        nama: '',
        nomorJuri: 1,
        daftarNilai: [],
        pengurangan: [],
        hukuman: [],
        kemantapan: 0,
      },
    },
    nomor_pool: 1,
    nomor_penampil: '1',
    tanggal_pertandingan: null,
  }
}

describe('realtime service seam', () => {
  let rt: RunningRealtime

  beforeAll(() => {
    rt = bootRealtime()
  })

  afterAll(() => {
    rt.close()
  })

  beforeEach(() => {
    resetRealtimeServices()
  })

  it('broadcasts get-data-pertandingan to the payload room, not the sender room', async () => {
    const payload = tandingPayload(13)
    const asked: number[] = []
    registerRealtimeServices({
      getTandingMatchData: async (pertandinganId) => {
        asked.push(pertandinganId)
        return payload
      },
    })

    const target = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
    const stale = await connect(rt.url, { type: 'tanding', pertandinganId: '9999' })
    try {
      await waitForRoom(rt.realtime, 'tanding-13', target.id!)
      await waitForRoom(rt.realtime, 'tanding-9999', stale.id!)

      const targetData = once<TandingPayload>(target, 'data-pertandingan')
      const staleData = expectNoEvent(stale, 'data-pertandingan', 300)

      // A stale tab joined to tanding-9999 asks for match 13.
      stale.emit('get-data-pertandingan', { pertandinganId: 13 })

      expect(await targetData).toEqual(payload)
      await staleData
      expect(asked).toEqual([13])
    } finally {
      target.close()
      stale.close()
    }
  })

  it('delegates input-skor with typed fields and broadcasts the fresh payload', async () => {
    const fresh = tandingPayload(13, 2)
    const calls: unknown[][] = []
    registerRealtimeServices({
      inputSkor: async (pertandinganId, nomorJuri, nilai) => {
        calls.push([pertandinganId, nomorJuri, nilai])
        return fresh
      },
    })

    const sender = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
    const observer = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
    try {
      await waitForRoom(rt.realtime, 'tanding-13', sender.id!)
      await waitForRoom(rt.realtime, 'tanding-13', observer.id!)

      const broadcast = once<TandingPayload>(observer, 'data-pertandingan')
      const nilai = { sudut: 'merah' as const, ronde: 1, indikator: '+' as const, nilai: 3, nilaiString: 3 }
      sender.emit('input-skor', { pertandinganId: '13', nomorJuri: '2', nilai })

      expect(await broadcast).toEqual(fresh)
      expect(calls).toEqual([[13, 2, nilai]])
    } finally {
      sender.close()
      observer.close()
    }
  })

  it('suppresses the broadcast when a mutating service returns null', async () => {
    // Legacy hapusSkor returns null when no entry matches and does not broadcast.
    registerRealtimeServices({
      hapusSkor: async () => null,
    })

    const sender = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
    const observer = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
    try {
      await waitForRoom(rt.realtime, 'tanding-13', sender.id!)
      await waitForRoom(rt.realtime, 'tanding-13', observer.id!)

      const none = expectNoEvent(observer, 'data-pertandingan', 300)
      sender.emit('hapus-skor', {
        pertandinganId: 13,
        nomorJuri: 1,
        ronde: 1,
        sudut: 'merah',
      })
      await none
    } finally {
      sender.close()
      observer.close()
    }
  })

  it('uses the kontrolRonde service result when registered', async () => {
    const calls: unknown[][] = []
    registerRealtimeServices({
      kontrolRonde: async (pertandinganId, ronde) => {
        calls.push([pertandinganId, ronde])
        return 2
      },
    })

    const sender = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
    const observer = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
    try {
      await waitForRoom(rt.realtime, 'tanding-13', sender.id!)
      await waitForRoom(rt.realtime, 'tanding-13', observer.id!)

      const broadcast = once<number>(observer, 'kontrol-ronde')
      sender.emit('kontrol-ronde', { pertandinganId: 13, ronde: 9 })

      expect(await broadcast).toBe(2)
      expect(calls).toEqual([[13, 9]])
    } finally {
      sender.close()
      observer.close()
    }
  })

  it('passes the handshake type to seni-pengumuman-skor', async () => {
    const payload = seniPayload(5)
    const calls: unknown[][] = []
    registerRealtimeServices({
      seniPengumumanSkor: async (pertandinganId, type) => {
        calls.push([pertandinganId, type])
        return payload
      },
    })

    const sender = await connect(rt.url, { type: 'tunggal', pertandinganId: '5' })
    const observer = await connect(rt.url, { type: 'tunggal', pertandinganId: '5' })
    try {
      await waitForRoom(rt.realtime, 'tunggal-5', sender.id!)
      await waitForRoom(rt.realtime, 'tunggal-5', observer.id!)

      const broadcast = once<SeniPayload>(observer, 'data-pertandingan-seni')
      sender.emit('seni-pengumuman-skor', { pertandinganId: 5 })

      expect(await broadcast).toEqual(payload)
      expect(calls).toEqual([[5, 'tunggal']])
    } finally {
      sender.close()
      observer.close()
    }
  })

  it('delegates ganda events with their documented fields', async () => {
    const payload = seniPayload(9)
    const calls: unknown[][] = []
    registerRealtimeServices({
      inputSkorGanda: async (...args) => {
        calls.push(args)
        return payload
      },
      inputSkorHukumanGanda: async (...args) => {
        calls.push(args)
        return payload
      },
      hapusSkorHukumanGanda: async (...args) => {
        calls.push(args)
        return payload
      },
      inputSkorPengurangan: async (...args) => {
        calls.push(args)
        return payload
      },
      inputSkorKemantapan: async (...args) => {
        calls.push(args)
        return payload
      },
      inputSkorHukuman: async (...args) => {
        calls.push(args)
        return payload
      },
      hapusSkorHukuman: async (...args) => {
        calls.push(args)
        return payload
      },
      setDiskualifikasi: async (...args) => {
        calls.push(args)
        return payload
      },
    })

    const sender = await connect(rt.url, { type: 'ganda', pertandinganId: '9' })
    const observer = await connect(rt.url, { type: 'ganda', pertandinganId: '9' })
    try {
      await waitForRoom(rt.realtime, 'ganda-9', sender.id!)
      await waitForRoom(rt.realtime, 'ganda-9', observer.id!)

      const events: Array<[string, Record<string, unknown>]> = [
        ['input-skor-pengurangan', { pertandinganId: 9, nomorJuri: 1, nilai: { nomorJurus: 2, nilai: -1 } }],
        ['input-skor-kemantapan', { pertandinganId: 9, nomorJuri: 1, nilai: 0 }],
        ['input-skor-hukuman', { pertandinganId: 9, nomorJuri: 1, hukuman: { kategori: 'w-5', nilai: -5 } }],
        ['hapus-skor-hukuman', { pertandinganId: 9, nomorJuri: 1 }],
        ['set-diskualifikasi', { pertandinganId: 9, nomorJuri: 1 }],
        ['input-skor-ganda', { pertandinganId: 9, nomorJuri: 1, nilai: 3, kategoriNilai: 'kekompakan' }],
        ['input-skor-hukuman-ganda', { pertandinganId: 9, nomorJuri: 1, kategori: 'senjata-jatuh' }],
        ['hapus-skor-hukuman-ganda', { pertandinganId: 9, nomorJuri: 1 }],
      ]

      for (const [event, eventPayload] of events) {
        const broadcast = once<SeniPayload>(observer, 'data-pertandingan-seni')
        sender.emit(event, eventPayload)
        expect(await broadcast).toEqual(payload)
      }

      expect(calls).toEqual([
        [9, 1, { nomorJurus: 2, nilai: -1 }],
        [9, 1, 0],
        [9, 1, { kategori: 'w-5', nilai: -5 }],
        [9, 1],
        [9, 1],
        [9, 1, 3, 'kekompakan'],
        [9, 1, 'senjata-jatuh'],
        [9, 1],
      ])
    } finally {
      sender.close()
      observer.close()
    }
  })

  it('is a safe no-op when no service is registered, and supports late registration', async () => {
    const sender = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
    try {
      await waitForRoom(rt.realtime, 'tanding-13', sender.id!)

      const noData = expectNoEvent(sender, 'data-pertandingan', 250)
      sender.emit('get-data-pertandingan', { pertandinganId: 13 })
      sender.emit('input-skor', {
        pertandinganId: 13,
        nomorJuri: 1,
        nilai: { sudut: 'merah', ronde: 1, nilai: 1 },
      })
      await noData

      // Registration after boot is honoured because handlers read the registry lazily.
      let reads = 0
      registerRealtimeServices({
        getTandingMatchData: async (id) => {
          reads += 1
          return tandingPayload(id)
        },
      })

      const data = once<TandingPayload>(sender, 'data-pertandingan')
      sender.emit('get-data-pertandingan', { pertandinganId: 13 })
      expect((await data).id).toBe(13)
      expect(reads).toBe(1)
    } finally {
      sender.close()
    }
  })

  it('does not crash on a throwing service and keeps serving events', async () => {
    registerRealtimeServices({
      getTandingMatchData: async () => {
        throw new Error('boom')
      },
    })

    const originalError = console.error
    console.error = () => {}
    const sender = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
    const observer = await connect(rt.url, { type: 'tanding', pertandinganId: '13' })
    try {
      await waitForRoom(rt.realtime, 'tanding-13', sender.id!)
      await waitForRoom(rt.realtime, 'tanding-13', observer.id!)

      sender.emit('get-data-pertandingan', { pertandinganId: 13 })
      await delay(100)

      // The socket and server survived the rejected service promise.
      expect(sender.connected).toBe(true)
      const echo = once(observer, 'timer-command')
      sender.emit('timer-command', { command: 'start' })
      expect(await echo).toEqual({ command: 'start' })
    } finally {
      sender.close()
      observer.close()
      console.error = originalError
    }
  })
})
