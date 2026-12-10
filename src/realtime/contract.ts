/**
 * Socket.IO wire contract — the frozen realtime public contract.
 *
 * Source of truth: `docs/audit/05-realtime.md` §2, §3, §9 and §10, plus the exact
 * payload shapes of `docs/audit/03-tanding-engine.md` §7 and
 * `docs/audit/04-seni-engine.md` §6.
 *
 * The 20 legacy client modules under `public/pertandingan/assets/js/modul/` are
 * NOT rewritten. They keep emitting/listening on these exact event names and read
 * these exact payload keys, so **nothing here may be renamed or reshaped**. The
 * production client bundle is socket.io 4.1.2 (protocol v5 / EIO=4); the new
 * server is socket.io 4.8.x, which is wire-compatible. Do not enable per-message
 * compression or a custom parser — the legacy bundle does not negotiate either.
 *
 * ---------------------------------------------------------------------------
 * Transport (audit 05 §5, §9)
 * ---------------------------------------------------------------------------
 * - Path: `/socket.io/` (socket.io default; `@socket.io/bun-engine` handles it).
 * - Transports: `polling` -> `websocket` upgrade, defaults on both sides.
 * - Handshake query read by the server: `type` and `pertandinganId`.
 *   A third key, `name`, is sent by every client and is intentionally ignored.
 * - Room template: `<type>-<pertandinganId>` — e.g. `tanding-13`, `tunggal-5`,
 *   `ganda-7`, `regu-9`, `seni-12`. One room per match; all five juri, dewan,
 *   timer and display screens of that match share it. There is no `gelanggang-N`
 *   room and no per-juri room (audit 05 §3.1).
 * - No auth, no CORS config, in-memory adapter => single process (parity with
 *   legacy; security backlog is owned by the rewrite plan D7).
 *
 * ---------------------------------------------------------------------------
 * Room semantics in the rewrite (audit 05 §3.3, REWRITE_PLAN §6 deviation 5)
 * ---------------------------------------------------------------------------
 * Legacy emitted with the *connection's* room even when a payload carried a
 * different `pertandinganId`. The rewrite derives the broadcast room from the
 * payload id (`<handshake type>-<payload pertandinganId>`), so a stale tab that
 * writes match 34 can no longer paint the scoreboard of match 12.
 *
 * `timer-command` is the one exception: the production timers send no
 * `pertandinganId` (audit 05 §2), so the rewrite relays to the sender's
 * handshake room. If a payload *does* carry `pertandinganId` (the legacy parity
 * fixture does), the payload-derived room wins.
 *
 * `refresh-pertandingan` carries a bare id (not an object) and fans `refresh`
 * out to every room whose name is exactly `<known type>-<id>`. This removes the
 * legacy substring match that also reloaded `tanding-123`, `ganda-312` and even
 * random socket-id rooms (audit 05 §3.2). All known types are matched because
 * the seni operator page joins the `seni-<id>` room while the actual seni
 * screens live in `tunggal-<id>` / `ganda-<id>` / `regu-<id>`; restricting the
 * fan-out to the sender's own type would break seni refresh.
 */
import type { Server, Socket } from 'socket.io'

/* ------------------------------------------------------------------------- *
 * Primitive value types (audit 05 §2, §9; audit 03 §4.3 / §7)
 * ------------------------------------------------------------------------- */

/** Match ids are numeric in the DB, but the wire carries `number | string` (§9). */
export type PertandinganId = number | string

/** Corner of the arena. Values are lowercase on the wire. */
export type Sudut = 'merah' | 'biru'

/** Tanding score indicator; stored but never interpreted by the server. */
export type Indikator = '+' | '-'

/** Scoring round (1..3). */
export type Ronde = 1 | 2 | 3

/**
 * One tanding score entry (`new DigiSilat.Nilai(...)`, globals.js:98-104).
 *
 * The production client always sends `indikator` and `nilaiString`
 * (`nilaiString` is a number for plain points and a string such as `"1+3"` for
 * combos). Both are optional here because the transport never validates them and
 * the legacy parity fixture (`fixtures/legacy/socket/tanding-input-skor.json`)
 * omits them.
 */
export interface Nilai {
  sudut: Sudut
  ronde: Ronde | number
  indikator?: Indikator
  nilai: number
  nilaiString?: number | string
}

/** Penalty categories of the tunggal/regu juri page (audit 05 §2). */
export type KategoriHukumanTunggalRegu =
  | 'keluar-garis'
  | 'salah-pakaian'
  | 'mengeluarkan-suara'
  | 'senjata-lepas'
  | 'w-5'
  | 'w-10'

/** Penalty categories of the ganda juri page (`nilaiHukuman` keys, audit 04 §6). */
export type KategoriHukumanGanda =
  | 'keluar-garis'
  | 'senjata-jatuh'
  | 'senjata-tidak-jatuh'
  | 'senjata-diluar-arena'
  | 'senjata-tidak-sesuai'
  | 'w-5'
  | 'w-10'

/** Ganda score component selector; `no-state` is silently ignored by legacy. */
export type KategoriNilaiGanda =
  | 'teknik-serang-bela'
  | 'kekompakan'
  | 'penghayatan'
  | 'no-state'

/* ------------------------------------------------------------------------- *
 * Legacy row shapes embedded in the socket payloads
 * (audit 03 §7 Pesilat/Kelas/Kontingen, audit 04 §6)
 * ------------------------------------------------------------------------- */

export interface Kelas {
  id: number
  created_at: string | null
  updated_at: string | null
  nama: string
  tournament_id: number
}

export interface Kontingen {
  id: number
  created_at: string | null
  updated_at: string | null
  nama: string
  tournament_id: number
}

export interface Pesilat {
  id: number
  created_at: string | null
  updated_at: string | null
  nama: string
  kontingen_id: number
  kelas_id: number
  tournament_id: number
  kelas?: Kelas
  kontingen?: Kontingen
}

export interface KategoriSeni {
  id: number
  created_at: string | null
  updated_at: string | null
  nama: string
  tournament_id: number
  jenis: 'TUNGGAL' | 'GANDA' | 'REGU'
}

export interface PesilatSeni {
  id: number
  created_at: string | null
  updated_at: string | null
  kategori_seni_id: number
  kontingen_id: number
  tournament_id: number
  nama: string
  kategori_seni?: KategoriSeni
  kontingen?: Kontingen
}

export interface JuriTanding {
  nama: string
  nomorJuri: number
  penilaian: Nilai[]
}

export interface NilaiPengurangan {
  nomorJurus: number | string
  nilai: -1
}

export interface NilaiHukumanTunggalRegu {
  kategori: KategoriHukumanTunggalRegu
  nilai: -5 | -10
}

export interface JuriSeni {
  nama: string
  nomorJuri: number
  daftarNilai: Array<{ nomorJurus: number; jumlahNilai: number }>
  pengurangan: NilaiPengurangan[]
  hukuman: NilaiHukumanTunggalRegu[]
  kemantapan: number
  diskualifikasi?: boolean
}

export interface JuriGanda {
  nama: string
  nomorJuri: number
  nilaiHukuman: Record<KategoriHukumanGanda, number>
  nilaiSerangBela: number
  nilaiKemantapan: number
  nilaiPenghayatan: number
  diskualifikasi?: boolean
}

export interface SkorAkhir {
  juriTeratas: JuriSeni | JuriGanda
  juriTerendah: JuriSeni | JuriGanda
  totalNilai: number
  nilaiTeratas: number
  nilaiTerendah: number
}

/* ------------------------------------------------------------------------- *
 * S->C payloads (audit 05 §9 "payloads")
 * ------------------------------------------------------------------------- */

/**
 * `data-pertandingan` — tanding live payload (audit 03 §7 field by field).
 *
 * The transport relays the service's return value verbatim. Note the legacy
 * traps that P4 must reproduce deliberately (or fix in the payload composer):
 * `pemenang` defaults to the truthy string `"-"`, `skor_merah`/`skor_biru` are
 * omitted when falsy, and `merah`/`biru` may be `null` or `{isBye:true}`.
 */
export interface TandingPayload {
  id: number
  ronde: Ronde | number
  merah: Pesilat | { isBye: true } | null
  biru: Pesilat | { isBye: true } | null
  kelas: Kelas
  nomor_partai: string | null
  dewanJuri: Record<string, JuriTanding>
  pemenang?: 'MERAH' | 'BIRU' | '-'
  alasan_kemenangan?: string
  skor_merah?: number
  skor_biru?: number
  updated_at?: string
  hasil_seri?: Array<{ nomor_juri: string; pemenang: Sudut }>
}

/**
 * `data-pertandingan-seni` — tunggal/ganda/regu live payload (audit 04 §6).
 *
 * A fresh, correctly initialised row always carries `pesilat`, `kategori`,
 * `dewanJuri`, `nomor_pool` and `nomor_penampil`; `dewanJuri`/`skor_akhir`/
 * `diskualifikasi` are absent on the legacy broken `{}` rows, hence optional.
 */
export interface SeniPayload {
  id?: number
  kategori: KategoriSeni
  pesilat: PesilatSeni
  dewanJuri?: Record<string, JuriSeni | JuriGanda>
  nomor_pool: number | null
  nomor_penampil: string | null
  tanggal_pertandingan?: string | null
  skor_akhir?: SkorAkhir | null
  diskualifikasi?: boolean
}

/* ------------------------------------------------------------------------- *
 * C->S payloads (audit 05 §2 / §9)
 * ------------------------------------------------------------------------- */

/** `get-data-pertandingan` — read request, no side effect. */
export interface GetDataPertandinganPayload {
  pertandinganId: PertandinganId
}

/** `input-skor` — push one juri score entry. */
export interface InputSkorPayload {
  pertandinganId: PertandinganId
  nomorJuri: number | string
  nilai: Nilai
}

/** `hapus-skor` — remove the last entry matching `(ronde, sudut)`. */
export interface HapusSkorPayload {
  pertandinganId: PertandinganId
  nomorJuri: number | string
  ronde: number
  sudut: Sudut
}

/** `kontrol-ronde` — set the active scoring round; server clamps to 1..3. */
export interface KontrolRondePayload {
  pertandinganId: PertandinganId
  ronde: number
}

/**
 * `timer-command` — pure relay, nothing persisted, never validated.
 *
 * Production tanding timers send `{command}` / `{countdown, command}`, seni
 * timers additionally send `countdown` on `stop` (audit 05 §6.3/§6.5). The
 * legacy parity fixture sends extra keys (`pertandinganId`, `ronde`, `durasi`,
 * uppercase `START`), so the relay must keep the object byte-for-byte.
 */
export interface TimerCommandPayload {
  command: 'start' | 'stop' | 'reset' | 'set' | (string & {})
  /** Required for `set`; also carried by seni `stop` (elapsed seconds). */
  countdown?: number
  /** Not sent by production timers; parity fixture only. Wins room derivation when present. */
  pertandinganId?: PertandinganId
  /** Extra keys are relayed verbatim (fixture: `ronde`, `durasi`). */
  [key: string]: unknown
}

/** `get-data-pertandingan-seni` — read request, no side effect. */
export interface GetDataPertandinganSeniPayload {
  pertandinganId: PertandinganId
}

/** `input-skor-pengurangan` — tunggal & regu penalty against a jurus. */
export interface InputSkorPenguranganPayload {
  pertandinganId: PertandinganId
  nomorJuri: number | string
  nilai: NilaiPengurangan
}

/** `input-skor-kemantapan` — tunggal & regu `kemantapan` (regu UI: kekompakan). */
export interface InputSkorKemantapanPayload {
  pertandinganId: PertandinganId
  nomorJuri: number | string
  nilai: number
}

/** `input-skor-hukuman` — tunggal & regu penalty entry. */
export interface InputSkorHukumanPayload {
  pertandinganId: PertandinganId
  nomorJuri: number | string
  hukuman: NilaiHukumanTunggalRegu
}

/** `hapus-skor-hukuman` — clear a juri's tunggal/regu penalty list. */
export interface HapusSkorHukumanPayload {
  pertandinganId: PertandinganId
  nomorJuri: number | string
}

/** `set-diskualifikasi` — mark one seni juri as disqualified (irreversible). */
export interface SetDiskualifikasiPayload {
  pertandinganId: PertandinganId
  nomorJuri: number | string
}

/** `seni-pengumuman-skor` — publish final seni scores; server uses handshake `type`. */
export interface SeniPengumumanSkorPayload {
  pertandinganId: PertandinganId
}

/** `input-skor-ganda` — one ganda score component. */
export interface InputSkorGandaPayload {
  pertandinganId: PertandinganId
  nomorJuri: number
  nilai: number
  kategoriNilai: KategoriNilaiGanda
}

/** `input-skor-hukuman-ganda` — increment one ganda penalty counter. */
export interface InputSkorHukumanGandaPayload {
  pertandinganId: PertandinganId
  nomorJuri: number | string
  kategori: KategoriHukumanGanda
}

/** `hapus-skor-hukuman-ganda` — zero every ganda penalty counter. */
export interface HapusSkorHukumanGandaPayload {
  pertandinganId: PertandinganId
  nomorJuri: number | string
}

/**
 * `refresh-pertandingan` — legacy sends a **bare id**, not an object
 * (`digisilat-admin.js:609,633`); it may be a number (jQuery `.data()`
 * coercion) or a string.
 */
export type RefreshPertandinganPayload = PertandinganId

/* ------------------------------------------------------------------------- *
 * Event maps
 * ------------------------------------------------------------------------- */

/**
 * Every live client->server event (audit 05 §10). Order mirrors the catalogue in
 * audit 05 §2.
 */
export interface ClientToServerEvents {
  'get-data-pertandingan': (payload: GetDataPertandinganPayload) => void
  'input-skor': (payload: InputSkorPayload) => void
  'hapus-skor': (payload: HapusSkorPayload) => void
  'kontrol-ronde': (payload: KontrolRondePayload) => void
  'timer-command': (payload: TimerCommandPayload) => void
  'get-data-pertandingan-seni': (payload: GetDataPertandinganSeniPayload) => void
  'input-skor-pengurangan': (payload: InputSkorPenguranganPayload) => void
  'input-skor-kemantapan': (payload: InputSkorKemantapanPayload) => void
  'input-skor-hukuman': (payload: InputSkorHukumanPayload) => void
  'hapus-skor-hukuman': (payload: HapusSkorHukumanPayload) => void
  'set-diskualifikasi': (payload: SetDiskualifikasiPayload) => void
  'seni-pengumuman-skor': (payload: SeniPengumumanSkorPayload) => void
  'input-skor-ganda': (payload: InputSkorGandaPayload) => void
  'input-skor-hukuman-ganda': (payload: InputSkorHukumanGandaPayload) => void
  'hapus-skor-hukuman-ganda': (payload: HapusSkorHukumanGandaPayload) => void
  'refresh-pertandingan': (aktifId: RefreshPertandinganPayload) => void
}

/** Every server->client event (audit 05 §10). */
export interface ServerToClientEvents {
  'data-pertandingan': (payload: TandingPayload) => void
  'data-pertandingan-seni': (payload: SeniPayload) => void
  /** Bare number 1..3, never an object (audit 05 §2 `kontrol-ronde`). */
  'kontrol-ronde': (ronde: number) => void
  'timer-command': (payload: TimerCommandPayload) => void
  /** No payload; the client runs `window.location.reload()` (globals.js:129-131). */
  refresh: () => void
}

/** No inter-server events (single-process in-memory adapter). */
export interface InterServerEvents {
  [event: string]: never
}

/** Values attached to each socket at handshake time. */
export interface SocketData {
  /** Legacy room string, `<query.type>-<query.pertandinganId>` (may be `undefined-undefined`). */
  room: string
  /** Normalised handshake `query.type` (first value if the client repeated it). */
  type: string
  /** Normalised handshake `query.pertandinganId` (first value if repeated). */
  pertandinganId: string
}

export type RealtimeSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>

export type RealtimeServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>

/* ------------------------------------------------------------------------- *
 * Event-name catalogues (documentation + runtime guards)
 * ------------------------------------------------------------------------- */

/** All live client->server event names, in audit 05 §10 order. */
export const CLIENT_TO_SERVER_EVENTS = [
  'get-data-pertandingan',
  'input-skor',
  'hapus-skor',
  'kontrol-ronde',
  'timer-command',
  'get-data-pertandingan-seni',
  'input-skor-pengurangan',
  'input-skor-kemantapan',
  'input-skor-hukuman',
  'hapus-skor-hukuman',
  'set-diskualifikasi',
  'seni-pengumuman-skor',
  'input-skor-ganda',
  'input-skor-hukuman-ganda',
  'hapus-skor-hukuman-ganda',
  'refresh-pertandingan',
] as const satisfies readonly (keyof ClientToServerEvents)[]

/** All server->client event names, in audit 05 §10 order. */
export const SERVER_TO_CLIENT_EVENTS = [
  'data-pertandingan',
  'data-pertandingan-seni',
  'kontrol-ronde',
  'timer-command',
  'refresh',
] as const satisfies readonly (keyof ServerToClientEvents)[]

/**
 * Dead client events that the legacy bundle still emits but that have **no**
 * server handler (audit 05 §2 "Events with no server handler", §8.3 says they
 * are removed at cut-over). The rewrite intentionally ignores them; they are
 * listed here so the contract is exhaustive and so nobody mistakes them for
 * missing behaviour.
 */
export const DEAD_CLIENT_TO_SERVER_EVENTS = [
  'koneksi',
  'koneksi-juri',
  'detilkoneksijuri',
  'pengumuman-pemenang',
  'get-data-turnamen',
  'simpan-data-turnamen',
  'pengumuman',
  'refreshTunggal',
  'refreshGanda',
  'refreshRegu',
] as const

/**
 * Handshake `type` values that name a room in the legacy client matrix
 * (audit 05 §1.3). `seni` is the admin/gelanggang page room; the four others are
 * the screen rooms. Any other handshake value still joins its literal
 * `<type>-<id>` room (legacy did not validate) but is excluded from
 * `refresh-pertandingan` fan-out.
 */
export const ROOM_TYPES = ['tanding', 'tunggal', 'ganda', 'regu', 'seni'] as const

export type RoomType = (typeof ROOM_TYPES)[number]

/** `<type>-<pertandinganId>`, exactly as legacy built it (audit 05 §1.1). */
export function roomName(type: string, pertandinganId: PertandinganId): string {
  return `${type}-${pertandinganId}`
}

/**
 * Parse a room name of the form `<known type>-<id>`.
 *
 * Returns `null` for anything else, in particular the private `socket.id` rooms
 * that also live in `io.sockets.adapter.rooms` (audit 05 §3.1/§3.2). The id is
 * kept as a string so exact comparison against `String(aktifId)` never depends on
 * number-vs-string coercion.
 */
export function parseRoomName(room: string): { type: RoomType; pertandinganId: string } | null {
  const match = /^(tanding|tunggal|ganda|regu|seni)-(.+)$/.exec(room)
  if (!match) return null
  return { type: match[1] as RoomType, pertandinganId: match[2]! }
}

/** Type guard used by the exact `refresh-pertandingan` fan-out. */
export function isRoomType(value: string): value is RoomType {
  return (ROOM_TYPES as readonly string[]).includes(value)
}
