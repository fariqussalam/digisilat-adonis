/**
 * Socket.IO event handlers + the service hook used by phases P4 (tanding live)
 * and P5 (seni live).
 *
 * The transport layer is deliberately dumb: it reads the legacy handshake, joins
 * the legacy room, validates just enough to avoid writing to `undefined`, and
 * relays payloads to the room derived from the **payload** `pertandinganId`
 * (audit 05 §3.3 fix, REWRITE_PLAN §6 deviation 5). No database behaviour lives
 * here: every stateful event is delegated to a {@link RealtimeServices} method
 * that P4/P5 attach with {@link registerRealtimeServices}. Until a service is
 * registered the event is a safe no-op (logged in development), so the socket
 * layer can boot before the domain exists.
 *
 * Preserved vs fixed (audit references):
 * - PRESERVED: room names/query keys (§1.1), event names and payload keys (§2,
 *   §9), `timer-command` as a verbatim, unvalidated, unpersisted relay (§2, §6.3,
 *   §6.5), `kontrol-ronde` broadcasting a **bare number** (§2), the legacy guard
 *   `if (!data.ronde) return` and the 1..3 clamp (§2; TandingService.js:92-100),
 *   mutation broadcasts only when the service returns a truthy fresh payload
 *   (§2), `refresh-pertandingan` taking a **bare id**.
 * - FIXED: broadcasts use the payload id instead of the connection room (§3.3);
 *   `refresh-pertandingan` matches room names exactly instead of by substring
 *   (§3.2); handler rejections are caught and logged instead of becoming
 *   unhandled rejections (§2 preamble); `null`/`undefined` service results do not
 *   broadcast a `null` payload (legacy emitted `null` for unknown seni ids and
 *   crashed the page JS — audit 04 §6 note). None of these change a happy-path
 *   payload.
 */
import {
  roomName,
  parseRoomName,
  type HapusSkorPayload,
  type HapusSkorHukumanGandaPayload,
  type HapusSkorHukumanPayload,
  type InputSkorGandaPayload,
  type InputSkorHukumanGandaPayload,
  type InputSkorHukumanPayload,
  type InputSkorKemantapanPayload,
  type InputSkorPayload,
  type InputSkorPenguranganPayload,
  type KategoriHukumanGanda,
  type KategoriNilaiGanda,
  type KontrolRondePayload,
  type Nilai,
  type NilaiHukumanTunggalRegu,
  type NilaiPengurangan,
  type PertandinganId,
  type RealtimeServer,
  type RealtimeSocket,
  type RefreshPertandinganPayload,
  type SeniPayload,
  type SeniPengumumanSkorPayload,
  type SetDiskualifikasiPayload,
  type Sudut,
  type TandingPayload,
  type TimerCommandPayload,
} from './contract'

/* ------------------------------------------------------------------------- *
 * Service registry (the P4/P5 seam)
 * ------------------------------------------------------------------------- */

/**
 * Domain services the realtime layer calls. Exactly one method per **stateful**
 * client event; the two pure relays (`timer-command`, `refresh-pertandingan`)
 * have no service by design.
 *
 * Contract for implementers (P4/P5):
 * - The first argument is the match id coerced to a number (legacy passed the
 *   raw payload value; the transport normalises it so services can rely on
 *   `number`). A payload with a missing/non-numeric id never reaches a service.
 * - `nomorJuri` is likewise coerced to an integer, but **not** range-checked:
 *   validation of 1..5 is a domain decision (audit 05 §7.4).
 * - Mutating methods must own the read-modify-write/transaction (rewrite plan
 *   D4/§6 deviation 4) and return the **fresh full payload** to broadcast, or
 *   `null`/`undefined` to suppress the broadcast exactly like the legacy
 *   `if (!latestData) return false` guards.
 * - Read methods return the payload to broadcast; `null`/`undefined` suppresses
 *   the emit (legacy emitted `null` for an unknown seni id, which crashed the
 *   client — suppressed here).
 * - `kontrolRonde` returns the persisted round (1..3) as a bare number.
 * - `seniPengumumanSkor` receives the normalised handshake `query.type` because
 *   legacy chooses the tunggal/regu/ganda routine from it, not from the payload
 *   (audit 05 §2).
 */
export interface RealtimeServices {
  /** `get-data-pertandingan` — read the tanding payload. */
  getTandingMatchData(pertandinganId: number): Promise<TandingPayload | null | undefined>
  /** `input-skor` — push one juri score entry. */
  inputSkor(
    pertandinganId: number,
    nomorJuri: number,
    nilai: Nilai,
  ): Promise<TandingPayload | null | undefined>
  /** `hapus-skor` — remove the last entry matching `(ronde, sudut)`. */
  hapusSkor(
    pertandinganId: number,
    nomorJuri: number,
    ronde: number,
    sudut: Sudut,
  ): Promise<TandingPayload | null | undefined>
  /** `kontrol-ronde` — clamp/persist the scoring round; returns the stored round. */
  kontrolRonde(pertandinganId: number, ronde: number): Promise<number>
  /** `get-data-pertandingan-seni` — read the seni payload. */
  getSeniMatchData(pertandinganId: number): Promise<SeniPayload | null | undefined>
  /** `input-skor-pengurangan` — tunggal & regu jurus penalty. */
  inputSkorPengurangan(
    pertandinganId: number,
    nomorJuri: number,
    nilai: NilaiPengurangan,
  ): Promise<SeniPayload | null | undefined>
  /** `input-skor-kemantapan` — tunggal & regu kemantapan/kekompakan. */
  inputSkorKemantapan(
    pertandinganId: number,
    nomorJuri: number,
    nilai: number,
  ): Promise<SeniPayload | null | undefined>
  /** `input-skor-hukuman` — tunggal & regu penalty entry. */
  inputSkorHukuman(
    pertandinganId: number,
    nomorJuri: number,
    hukuman: NilaiHukumanTunggalRegu,
  ): Promise<SeniPayload | null | undefined>
  /** `hapus-skor-hukuman` — clear a juri's tunggal/regu penalties. */
  hapusSkorHukuman(pertandinganId: number, nomorJuri: number): Promise<SeniPayload | null | undefined>
  /** `set-diskualifikasi` — mark a seni juri disqualified (irreversible, audit 05 §7.4). */
  setDiskualifikasi(pertandinganId: number, nomorJuri: number): Promise<SeniPayload | null | undefined>
  /** `seni-pengumuman-skor` — publish final scores; `type` is handshake `query.type`. */
  seniPengumumanSkor(pertandinganId: number, type: string): Promise<SeniPayload | null | undefined>
  /** `input-skor-ganda` — one ganda component (`no-state` is ignored by legacy). */
  inputSkorGanda(
    pertandinganId: number,
    nomorJuri: number,
    nilai: number,
    kategoriNilai: KategoriNilaiGanda,
  ): Promise<SeniPayload | null | undefined>
  /** `input-skor-hukuman-ganda` — increment one ganda penalty counter. */
  inputSkorHukumanGanda(
    pertandinganId: number,
    nomorJuri: number,
    kategori: KategoriHukumanGanda,
  ): Promise<SeniPayload | null | undefined>
  /** `hapus-skor-hukuman-ganda` — zero every ganda penalty counter. */
  hapusSkorHukumanGanda(
    pertandinganId: number,
    nomorJuri: number,
  ): Promise<SeniPayload | null | undefined>
}

export type RealtimeServiceName = keyof RealtimeServices

/**
 * Shallow-merged registry so P4 and P5 can attach their services independently
 * (`registerRealtimeServices({ getTandingMatchData })` then
 * `registerRealtimeServices({ getSeniMatchData })`). Last registration wins per
 * method. Handlers read the registry at event time, so registering after
 * `createRealtime()` has booted works too.
 */
let services: Partial<RealtimeServices> = {}

/** Attach/replace domain services. Partial; other methods keep their previous value. */
export function registerRealtimeServices(next: Partial<RealtimeServices>): void {
  services = { ...services, ...next }
}

/** Current registry (read-only view; useful in diagnostics/tests). */
export function getRealtimeServices(): Readonly<Partial<RealtimeServices>> {
  return services
}

/** Clear the registry. Test helper; never called by app code. */
export function resetRealtimeServices(): void {
  services = {}
}

/* ------------------------------------------------------------------------- *
 * Small utilities
 * ------------------------------------------------------------------------- */

function isDevelopment(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test'
}

function devLog(event: string, message: string): void {
  if (isDevelopment()) console.debug(`[realtime] ${event}: ${message}`)
}

function missingService(event: string): void {
  devLog(event, 'no service registered yet, ignoring event')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Coerce a wire match id (`number | string`) to a finite number. */
function toMatchId(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/** Coerce `number | string` to an integer, keeping legacy's loose coercion. */
function toInteger(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null
}

/**
 * Legacy clamp from `TandingService.kontrolRonde` (audit 03 §4.4): bound to
 * 1..3, no truncation (2.7 stays 2.7). Used only when no `kontrolRonde` service
 * is registered; P4's service owns persistence and clamping afterwards.
 */
export function clampRonde(ronde: number): number {
  if (ronde > 3) return 3
  if (ronde < 1) return 1
  return ronde
}

/** Broadcast room for a payload, replacing the legacy connection-room bug. */
function roomForPayload(socket: RealtimeSocket, pertandinganId: number): string {
  return roomName(socket.data.type, pertandinganId)
}

function requirePertandinganId(
  payload: Record<string, unknown>,
  event: string,
): number | null {
  const id = toMatchId(payload.pertandinganId)
  if (id === null) devLog(event, 'missing or non-numeric pertandinganId, ignoring event')
  return id
}

function payloadRecord(value: unknown, event: string): Record<string, unknown> | null {
  if (!isRecord(value)) {
    devLog(event, 'malformed payload, ignoring event')
    return null
  }
  return value
}

/** Run an async handler without ever producing an unhandled rejection. */
function run(event: string, task: () => Promise<void>): void {
  task().catch((error: unknown) => {
    console.error(`[realtime] ${event} handler failed:`, error)
  })
}

/* ------------------------------------------------------------------------- *
 * Pure relays (no service)
 * ------------------------------------------------------------------------- */

/**
 * `timer-command` — verbatim relay (audit 05 §2). Nothing is persisted,
 * validated, re-ordered or timestamped; clock state is intentionally not kept
 * server-side (legacy parity, audit 05 §4.2/§6.3/§6.5).
 *
 * Room: if the payload carries `pertandinganId` (legacy parity fixture does) the
 * payload-derived room is used; production timers send only
 * `{command, countdown?}`, so they keep the legacy behaviour of relaying to the
 * sender's handshake room.
 */
function timerCommandRoom(socket: RealtimeSocket, payload: unknown): string {
  if (isRecord(payload)) {
    const id = toMatchId(payload.pertandinganId)
    if (id !== null) return roomForPayload(socket, id)
  }
  return socket.data.room
}

/**
 * `refresh-pertandingan` — fan `refresh` out to every room whose name is
 * **exactly** `<known type>-<id>` (audit 05 §3.2 fix).
 *
 * All known room types are matched on purpose: the seni operator page joins
 * `seni-<id>` while the seni screens live in `tunggal-<id>` / `ganda-<id>` /
 * `regu-<id>`, so a sender-type-only fan-out would never reload them. Socket-id
 * private rooms are skipped by {@link parseRoomName}; the legacy substring match
 * (which reloaded `tanding-123`, `ganda-312`, …) is gone.
 */
export function broadcastRefresh(io: RealtimeServer, aktifId: RefreshPertandinganPayload | unknown): void {
  if (aktifId === undefined || aktifId === null || aktifId === '') return
  const wanted = String(aktifId).trim()
  if (wanted === '') return
  for (const room of io.sockets.adapter.rooms.keys()) {
    const parsed = parseRoomName(room)
    if (parsed && parsed.pertandinganId === wanted) {
      io.to(room).emit('refresh')
    }
  }
}

/* ------------------------------------------------------------------------- *
 * Connection wiring
 * ------------------------------------------------------------------------- */

/**
 * Register every live event handler on one connected socket.
 *
 * `socket.data.room` must already be set (index.ts does it before calling this).
 * Dead legacy events (`koneksi-juri`, `detilkoneksijuri`, `pengumuman-pemenang`,
 * `refreshTunggal`, …) are intentionally left unregistered: socket.io ignores
 * unknown events, and audit 05 §8.3 removes them at cut-over. Emitting one is a
 * verified no-op, not a crash.
 */
export function registerSocketHandlers(io: RealtimeServer, socket: RealtimeSocket): void {
  /* ---------------- Tanding ---------------- */

  socket.on('get-data-pertandingan', (payload: GetDataPertandinganLike) => {
    run('get-data-pertandingan', async () => {
      const record = payloadRecord(payload, 'get-data-pertandingan')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'get-data-pertandingan')
      if (pertandinganId === null) return
      const api = services
      if (!api.getTandingMatchData) return missingService('get-data-pertandingan')
      const data = await api.getTandingMatchData(pertandinganId)
      if (data != null) {
        io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan', data)
      }
    })
  })

  socket.on('input-skor', (payload: InputSkorPayload) => {
    run('input-skor', async () => {
      const record = payloadRecord(payload, 'input-skor')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'input-skor')
      if (pertandinganId === null) return
      const nomorJuri = toInteger(record.nomorJuri)
      if (nomorJuri === null) return devLog('input-skor', 'missing or invalid nomorJuri')
      if (!isRecord(record.nilai)) return devLog('input-skor', 'missing nilai')
      const api = services
      if (!api.inputSkor) return missingService('input-skor')
      const data = await api.inputSkor(pertandinganId, nomorJuri, record.nilai as unknown as Nilai)
      if (data) io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan', data)
    })
  })

  socket.on('hapus-skor', (payload: HapusSkorPayload) => {
    run('hapus-skor', async () => {
      const record = payloadRecord(payload, 'hapus-skor')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'hapus-skor')
      if (pertandinganId === null) return
      const nomorJuri = toInteger(record.nomorJuri)
      const ronde = toInteger(record.ronde)
      if (nomorJuri === null || ronde === null) {
        return devLog('hapus-skor', 'missing or invalid nomorJuri/ronde')
      }
      const api = services
      if (!api.hapusSkor) return missingService('hapus-skor')
      const data = await api.hapusSkor(
        pertandinganId,
        nomorJuri,
        ronde,
        record.sudut as string as Sudut,
      )
      if (data) io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan', data)
    })
  })

  socket.on('kontrol-ronde', (payload: KontrolRondePayload) => {
    run('kontrol-ronde', async () => {
      const record = payloadRecord(payload, 'kontrol-ronde')
      if (!record) return
      // Legacy guard: `if (!data.ronde) return false` (socket.js:40) — 0 is a no-op.
      if (!record.ronde) return
      const pertandinganId = requirePertandinganId(record, 'kontrol-ronde')
      if (pertandinganId === null) return
      const requested = toInteger(record.ronde)
      if (requested === null) return devLog('kontrol-ronde', 'non-numeric ronde')
      const api = services
      const ronde = api.kontrolRonde
        ? await api.kontrolRonde(pertandinganId, requested)
        : clampRonde(requested)
      if (typeof ronde === 'number' && Number.isFinite(ronde)) {
        io.to(roomForPayload(socket, pertandinganId)).emit('kontrol-ronde', ronde)
      }
    })
  })

  socket.on('timer-command', (payload: TimerCommandPayload) => {
    // Pure relay: never await, never persist, emit the exact received object.
    io.to(timerCommandRoom(socket, payload)).emit('timer-command', payload)
  })

  socket.on('refresh-pertandingan', (aktifId: RefreshPertandinganPayload) => {
    broadcastRefresh(io, aktifId)
  })

  /* ---------------- Seni ---------------- */

  socket.on('get-data-pertandingan-seni', (payload: GetDataPertandinganSeniLike) => {
    run('get-data-pertandingan-seni', async () => {
      const record = payloadRecord(payload, 'get-data-pertandingan-seni')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'get-data-pertandingan-seni')
      if (pertandinganId === null) return
      const api = services
      if (!api.getSeniMatchData) return missingService('get-data-pertandingan-seni')
      const data = await api.getSeniMatchData(pertandinganId)
      if (data != null) {
        io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan-seni', data)
      }
    })
  })

  socket.on('input-skor-pengurangan', (payload: InputSkorPenguranganPayload) => {
    run('input-skor-pengurangan', async () => {
      const record = payloadRecord(payload, 'input-skor-pengurangan')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'input-skor-pengurangan')
      if (pertandinganId === null) return
      const nomorJuri = toInteger(record.nomorJuri)
      if (nomorJuri === null) return devLog('input-skor-pengurangan', 'missing or invalid nomorJuri')
      if (!isRecord(record.nilai)) return devLog('input-skor-pengurangan', 'missing nilai')
      const api = services
      if (!api.inputSkorPengurangan) return missingService('input-skor-pengurangan')
      const data = await api.inputSkorPengurangan(
        pertandinganId,
        nomorJuri,
        record.nilai as unknown as NilaiPengurangan,
      )
      if (data) io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan-seni', data)
    })
  })

  socket.on('input-skor-kemantapan', (payload: InputSkorKemantapanPayload) => {
    run('input-skor-kemantapan', async () => {
      const record = payloadRecord(payload, 'input-skor-kemantapan')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'input-skor-kemantapan')
      if (pertandinganId === null) return
      const nomorJuri = toInteger(record.nomorJuri)
      const nilai = toInteger(record.nilai)
      if (nomorJuri === null || nilai === null) {
        return devLog('input-skor-kemantapan', 'missing or invalid nomorJuri/nilai')
      }
      const api = services
      if (!api.inputSkorKemantapan) return missingService('input-skor-kemantapan')
      const data = await api.inputSkorKemantapan(pertandinganId, nomorJuri, nilai)
      if (data) io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan-seni', data)
    })
  })

  socket.on('input-skor-hukuman', (payload: InputSkorHukumanPayload) => {
    run('input-skor-hukuman', async () => {
      const record = payloadRecord(payload, 'input-skor-hukuman')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'input-skor-hukuman')
      if (pertandinganId === null) return
      const nomorJuri = toInteger(record.nomorJuri)
      if (nomorJuri === null) return devLog('input-skor-hukuman', 'missing or invalid nomorJuri')
      if (!isRecord(record.hukuman)) return devLog('input-skor-hukuman', 'missing hukuman')
      const api = services
      if (!api.inputSkorHukuman) return missingService('input-skor-hukuman')
      const data = await api.inputSkorHukuman(
        pertandinganId,
        nomorJuri,
        record.hukuman as unknown as NilaiHukumanTunggalRegu,
      )
      if (data) io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan-seni', data)
    })
  })

  socket.on('hapus-skor-hukuman', (payload: HapusSkorHukumanPayload) => {
    run('hapus-skor-hukuman', async () => {
      const record = payloadRecord(payload, 'hapus-skor-hukuman')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'hapus-skor-hukuman')
      if (pertandinganId === null) return
      const nomorJuri = toInteger(record.nomorJuri)
      if (nomorJuri === null) return devLog('hapus-skor-hukuman', 'missing or invalid nomorJuri')
      const api = services
      if (!api.hapusSkorHukuman) return missingService('hapus-skor-hukuman')
      const data = await api.hapusSkorHukuman(pertandinganId, nomorJuri)
      if (data) io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan-seni', data)
    })
  })

  socket.on('set-diskualifikasi', (payload: SetDiskualifikasiPayload) => {
    run('set-diskualifikasi', async () => {
      const record = payloadRecord(payload, 'set-diskualifikasi')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'set-diskualifikasi')
      if (pertandinganId === null) return
      const nomorJuri = toInteger(record.nomorJuri)
      if (nomorJuri === null) return devLog('set-diskualifikasi', 'missing or invalid nomorJuri')
      const api = services
      if (!api.setDiskualifikasi) return missingService('set-diskualifikasi')
      const data = await api.setDiskualifikasi(pertandinganId, nomorJuri)
      if (data) io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan-seni', data)
    })
  })

  socket.on('seni-pengumuman-skor', (payload: SeniPengumumanSkorPayload) => {
    run('seni-pengumuman-skor', async () => {
      const record = payloadRecord(payload, 'seni-pengumuman-skor')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'seni-pengumuman-skor')
      if (pertandinganId === null) return
      const api = services
      if (!api.seniPengumumanSkor) return missingService('seni-pengumuman-skor')
      // Legacy picks the scoring routine from the handshake type, not the payload.
      const data = await api.seniPengumumanSkor(pertandinganId, socket.data.type)
      if (data) io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan-seni', data)
    })
  })

  socket.on('input-skor-ganda', (payload: InputSkorGandaPayload) => {
    run('input-skor-ganda', async () => {
      const record = payloadRecord(payload, 'input-skor-ganda')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'input-skor-ganda')
      if (pertandinganId === null) return
      const nomorJuri = toInteger(record.nomorJuri)
      const nilai = toInteger(record.nilai)
      if (nomorJuri === null || nilai === null) {
        return devLog('input-skor-ganda', 'missing or invalid nomorJuri/nilai')
      }
      if (typeof record.kategoriNilai !== 'string') {
        return devLog('input-skor-ganda', 'missing kategoriNilai')
      }
      const api = services
      if (!api.inputSkorGanda) return missingService('input-skor-ganda')
      const data = await api.inputSkorGanda(
        pertandinganId,
        nomorJuri,
        nilai,
        record.kategoriNilai as KategoriNilaiGanda,
      )
      if (data) io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan-seni', data)
    })
  })

  socket.on('input-skor-hukuman-ganda', (payload: InputSkorHukumanGandaPayload) => {
    run('input-skor-hukuman-ganda', async () => {
      const record = payloadRecord(payload, 'input-skor-hukuman-ganda')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'input-skor-hukuman-ganda')
      if (pertandinganId === null) return
      const nomorJuri = toInteger(record.nomorJuri)
      if (nomorJuri === null) {
        return devLog('input-skor-hukuman-ganda', 'missing or invalid nomorJuri')
      }
      if (typeof record.kategori !== 'string') return devLog('input-skor-hukuman-ganda', 'missing kategori')
      const api = services
      if (!api.inputSkorHukumanGanda) return missingService('input-skor-hukuman-ganda')
      const data = await api.inputSkorHukumanGanda(
        pertandinganId,
        nomorJuri,
        record.kategori as KategoriHukumanGanda,
      )
      if (data) io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan-seni', data)
    })
  })

  socket.on('hapus-skor-hukuman-ganda', (payload: HapusSkorHukumanGandaPayload) => {
    run('hapus-skor-hukuman-ganda', async () => {
      const record = payloadRecord(payload, 'hapus-skor-hukuman-ganda')
      if (!record) return
      const pertandinganId = requirePertandinganId(record, 'hapus-skor-hukuman-ganda')
      if (pertandinganId === null) return
      const nomorJuri = toInteger(record.nomorJuri)
      if (nomorJuri === null) {
        return devLog('hapus-skor-hukuman-ganda', 'missing or invalid nomorJuri')
      }
      const api = services
      if (!api.hapusSkorHukumanGanda) return missingService('hapus-skor-hukuman-ganda')
      const data = await api.hapusSkorHukumanGanda(pertandinganId, nomorJuri)
      if (data) io.to(roomForPayload(socket, pertandinganId)).emit('data-pertandingan-seni', data)
    })
  })
}

/* ------------------------------------------------------------------------- *
 * Internal helper types
 * ------------------------------------------------------------------------- */

/** Runtime-loose view of the read payloads; values are validated by guards. */
type GetDataPertandinganLike = { pertandinganId?: PertandinganId }
type GetDataPertandinganSeniLike = { pertandinganId?: PertandinganId }
