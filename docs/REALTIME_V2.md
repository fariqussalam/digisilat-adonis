# Realtime v2 — protocol, state and migration

Status: **delivered** (2026-12-11, branch `rewrite`). Implements workstream B of
[`docs/EVOLUTION_PLAN.md`](EVOLUTION_PLAN.md) §5 / Phase 3. Contract:
[`shared/live-v2.ts`](../shared/live-v2.ts). State machine:
[`shared/match-state.ts`](../shared/match-state.ts).

Every React live screen (tanding and seni) now talks to the `/live` namespace.
Realtime v1 (the frozen legacy contract in `src/realtime/contract.ts`) is still
mounted byte-identically on the default namespace for the parity fixture suite;
it is deleted in Phase 7.

---

## 1. Why

v1 was a relay with no trust boundary, no acknowledgement and no authoritative
state: a flaky tablet could double-score, a reload lost the timer, and anyone on
the LAN could emit `input-skor` for any match. v2 adds those guarantees without
changing the scoring rules or the payload shapes the screens render.

| v1 problem | v2 answer |
|---|---|
| Anyone can score anything | Signed `/live` token binds role + match + judge number |
| Retry after reconnect can duplicate | `eventId` + 10-minute replay cache; original ack returned |
| Frames can arrive stale/out of order | Monotonic `version` per match; gap → `sync` |
| Timer lives in the browser | `match_timer` row; server emits `startedAt`/`duration`/`running` |
| Whole payload has no status rules | `shared/match-state.ts` transitions return `INVALID_TRANSITION` |
| No visibility of connected tablets | `presence` event (dewan sees 5 judges, or 4) |

## 2. Topology

```
React live screen
  │  GET /api/v2/live/token?type=tanding&matchId=13&role=juri&judgeNo=3
  │  ← 200 { "data": { token, expiresAt, claims } }
  │  io('/live', { auth: { token } })
  ▼
Socket.IO namespace /live  ── handshake verifies HMAC token (APP_KEY)
  │                          joins v2:match:13 and v2:match:13:role:juri
  │  sync { matchId, sinceVersion? }
  │  ← ack { ok: true, version, state }        (full frame incl. timer)
  │  score:add { matchId, eventId, … }
  ▼                          → domain service (same one v1 uses) in a transaction
  │                          → bump version → broadcast `state` to v2:match:13
  │  ← ack { ok: true, version }               → client drops its outbox entry
```

Errors from the token endpoint keep the standard API envelope
`{ "error": { "code", "message" } }` with HTTP 400 (`INVALID_PAYLOAD`) or 404
(`UNKNOWN_MATCH`) and the realtime protocol's own codes.

Same process, same SQLite file and the same domain services
(`src/domain/*-live.ts`) as v1. v1 rooms (`tanding-13`, `seni-13`, …) are
untouched; v2 rooms are separate, so a v1 `refresh` never reaches a v2 screen and
vice versa.

## 3. Identity and rooms

### Token endpoint

`GET /api/v2/live/token?type=&matchId=&role=&judgeNo=` — one capability per live
screen. The `handleApi` seam wraps every plain handler result in the standard
`{ data }` envelope (`shared/http.ts`), so the final HTTP body is:

```json
{
  "data": {
    "token": "eyJ2IjoyLCJtYXRjaElkIjoxMy…",
    "expiresAt": 1797000000,
    "claims": { "matchId": 13, "type": "tanding", "role": "juri", "judgeNo": 3 }
  }
}
```

| Request | Rule |
|---|---|
| `type` | `tanding` · `tunggal` · `ganda` · `regu` · `seni` (`seni` = the operator page) |
| `matchId` | Positive integer; must exist in the physical table for `type` (`404 UNKNOWN_MATCH` otherwise) |
| `role` | `admin` · `dewan` · `juri` · `timer` · `display` |
| `judgeNo` | Required (1–5) for `juri`; ignored for every other role |

### Token format

`base64url(JSON claims)` + `.` + `base64url(HMAC-SHA256(payload, APP_KEY))`.
Claims are `{ v: 2, matchId, type, role, judgeNo?, exp }`; lifetime is 8 hours
(`LIVE_TOKEN_TTL_SECONDS`, a tournament day with margin). Verification uses
`crypto.timingSafeEqual` and rejects malformed, tampered, expired and non-v2
tokens before the socket joins any room. The token endpoint validates the match
row (`readMatchStatus`) before minting and returns `claims` WITHOUT `v`/`exp`,
matching `liveTokenResponseSchema`; `v`/`exp` live inside the signed token.

### It is a capability, not authentication

Auth is deferred (decision 2026-12-10). Anyone who can reach the token endpoint
can mint any role for any match, so this stops accidental cross-match/cross-role
writes (a stale tab, a copy-pasted URL, a display screen scoring) and makes the
role rule explicit — it is **not** an identity claim. The role, match and judge
number are read from the signed token and never from client event data.
`docs/SECURITY.md` §3/§4 documents this distinction; do not describe it as login.

### Rooms

| Room | Who joins |
|---|---|
| `v2:match:<id>` | every `/live` socket of the match (all roles) — `state`/`timer:state`/`presence` |
| `v2:match:<id>:role:<role>` | every socket of that role (targeted commands; presence is not scoped here) |

## 4. Events and acks

Full schemas: `shared/live-v2.ts`. Every mutation ack is
`{ ok: true, version, replayed? }` or `{ ok: false, code, message, version? }`.
`sync` additionally carries `state`, the full frame
`{ matchId, type, version, payload, timer }`.

| Event | Role(s) | Behaviour |
|---|---|---|
| `sync` | all | Ack carries `state` + `timer` at the current version; never version-bumped or rate-limited |
| `score:add` | juri | Judge number comes from the token; `label` preserves `"1+3"` combos; rejected with `INVALID_TRANSITION` on `SELESAI` |
| `score:remove` | juri | Removes the last matching `(juri, round, side)` entry; a no-op stays `ok` without a version bump |
| `round:set` | admin, dewan, timer | Domain clamps to 1..3, persists `skor_ronde` |
| `match:start` | admin, dewan | Tanding: runs the legacy **venue reset** — every other `BERJALAN` match in the same `nomor_gelanggang` (across tournaments) returns to `BELUM_DIMULAI`, each gets its own version bump and `state` frame. Seni: initialises the performance, then `BERJALAN` |
| `match:finish` | admin, dewan | Tanding: writes the winner announcement; **the match stays `BERJALAN`** (deviation V4 deliberately preserved so the gelanggang/halaman loaders keep resolving the running match). Seni: marks the performance `SELESAI` (deviation V1) |
| `timer:set` / `start` / `stop` / `reset` | admin, dewan, timer | Persisted in `match_timer`, broadcast as `timer:state`; no version bump; idempotent when already running/stopped |
| `seni:command` | admin, dewan, juri | Kind `pengurangan` · `kemantapan` · `hukuman` · `hukuman-ganda` · `remove-hukuman` · `ganda` · `remove-ganda` · `disqualify` · `publish` · `start`. Juri scoring uses the token's judge number; admin/dewan may pass `data.nomorJuri`. `publish` computes the result and sets `SELESAI`; `start` initialises to `BERJALAN` |

Server → client:

| Event | Payload |
|---|---|
| `state` | `{ matchId, type, version, payload, timer }` after every version change |
| `timer:state` | `{ ...timer, matchId }` after every timer command or out-of-band change |
| `presence` | `{ matchId, connected: [{ role, judgeNo? }] }`, deduplicated and ordered |
| `error` | `{ code, message, eventId? }` for protocol errors not tied to an ack |
| `server:shutdown` | Emitted once before a planned shutdown |

`payload` is the **existing** v1 payload, unchanged: the v2 layer never
re-projects scores, so every rendering rule the screens already implement
(`shared/live.ts` projections) still applies.

Ack error codes: `INVALID_PAYLOAD`, `FORBIDDEN`, `INVALID_TRANSITION`,
`UNKNOWN_MATCH`, `RATE_LIMITED`, `INTERNAL`, plus `STALE_VERSION` reserved in
the contract (not emitted yet; the client resolves staleness with `sync`).

### Mutation pipeline

Every mutation is checked in this order before any domain call: role rights from
the signed token (`LIVE_ROLE_RIGHTS`) → judge binding for `score:*` → per-socket
rate limit → zod payload schema → token match binding → replay cache → domain
transaction → version bump → `state` broadcast → ack. Failures before the
replay-cache lookup are not cached.

### Out-of-band HTTP mutations

Tanding `mulai-pertandingan` / `pengumuman-pemenang-baru` and seni
`mulai-pertandingan` are still legacy HTTP POSTs. After they commit, the handlers
call `broadcastMatchState()` (`src/realtime/v2/broadcast.ts`), which bumps the
match version itself, reads the fresh v1 payload + persisted timer and emits
`state` + `timer:state` to `v2:match:<id>`. It is best-effort: no bound engine or
any DB/broadcast error is a silent no-op, never a failed request.

## 5. Version, dedupe, rate limits

- `version` is a column on `pertandingan` and `pertandingan_seni` (`INTEGER NOT
  NULL DEFAULT 0`). It is bumped atomically with `UPDATE … RETURNING` once the
  mutation lands: tanding score/round and the status transitions bump inside the
  same transaction as the domain write; seni scoring/publish bump immediately
  after their transactional domain service commits. Out-of-band HTTP broadcasts
  bump it too. `state` frames carry it; the client drops frames with
  `version <= known` and calls `sync` when `version > known + 1`.
- Dedupe key `(matchId, role, judgeNo, eventId)`, in-memory TTL cache,
  `LIVE_DEDUPE_TTL_MS = 10 min` (single process by contract). A replay returns
  the stored ack; successful replays are marked `replayed: true` and the mutation
  never runs twice.
- Per-socket token bucket: `LIVE_RATE_PER_SECOND = 20`, `LIVE_RATE_BURST = 40`.
  Violations get `{ ok: false, code: 'RATE_LIMITED' }`. `sync` is exempt: a
  reconnecting screen must resynchronise immediately.
- `INVALID_TRANSITION` for illegal status changes; scoring is refused on
  `SELESAI` (`canScore`), timers too (`canRunTimer`).

## 6. Timer persistence

New `match_timer` table (migration `0002_legal_rocket_racer.sql`):

```sql
CREATE TABLE match_timer (
  match_type TEXT NOT NULL,            -- storage kind: 'tanding' | 'seni'
  pertandingan_id INTEGER NOT NULL,
  mode TEXT NOT NULL,                  -- 'countdown' | 'countup'
  running INTEGER NOT NULL DEFAULT 0,  -- CHECK (running IN (0,1))
  started_at INTEGER NOT NULL DEFAULT 0,   -- epoch ms, 0 when stopped
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (match_type, pertandingan_id)
) STRICT;
```

- `match_type` is the **storage** kind, not the wire type: `tanding`, or `seni`
  for all four wire types (`tunggal`/`ganda`/`regu`/`seni`), because
  `pertandingan` and `pertandingan_seni` have independent id sequences.
- The migration also declares CHECK constraints for `match_type`, `mode`,
  `running ∈ {0,1}`, `started_at >= 0` and `duration_seconds >= 0`; the table is
  STRICT.
- No foreign key by design: one key part (`match_type`) selects which match
  table `pertandingan_id` refers to, so no single FK target exists. The protocol
  always validates the match row first (`UNKNOWN_MATCH`).
- Mode is derived from the match kind: tanding counts down, seni counts up.
  Countdown derives `remaining = duration - (now - startedAt)`; countup derives
  `elapsed = duration + (now - startedAt)`.
- Timer commands never bump `version`; they write the row and emit
  `timer:state`. `sync` always includes the persisted timer.
- The client recomputes every 100 ms from wall-clock time and re-anchors on
  every `timer:state`/`sync`, so clock drift cannot accumulate.

Drizzle migrations are additive and idempotent. `startServer()` applies them at
boot (`openDb(); runMigrations(db())` in `src/server.ts`) before serving
requests, so a new image can never run against a DB missing `version` or
`match_timer` — including a bare `bun src/server.ts` run and the container path.

## 7. Client library (React)

`web/src/lib/live/v2/`:

| File | Responsibility |
|---|---|
| `token.ts` | fetch + cache token per `(type, matchId, role, judgeNo)`; refetch when < 5 min remain or on a rejected reconnect; unwraps the `{ data }` envelope |
| `socket.ts` | `io('/live', { auth })`, reconnect, presence, `sync` on (re)connect |
| `outbox.ts` | ordered mutation queue: `eventId`, send, ack timeout, exponential retry, replay-safe |
| `state.ts` | frame reducer: version gap detection, stale-frame drop, timer re-anchor |
| `use-live-match.ts` | `useLiveMatch()` hook: `{ state, payload, timer, version, connected, presence, actions, error, sync, clearError, socket }` |
| `legacy-adapter.ts` | drop-in `useLiveLegacySocket` translating v1 emit names → v2 events (bounded migration helper; no screen needs it now) |
| `index.ts` | public surface for the screens |

Outbox rules: mutations are serialised per socket, `eventId = crypto.randomUUID()`;
ack timeout **4 s**, retry backoff **250 ms → 2 s cap**, **max 8 attempts**; on
reconnect the queue is replayed in order before accepting new mutations; ack
errors remove the entry and surface the error. `INVALID_PAYLOAD`, `FORBIDDEN`
and `INVALID_TRANSITION` are never retried. Actions never paint optimistically:
the server broadcast is the only source of truth (legacy parity).

## 8. Adoption

All live screens are on v2; none imports a v1 hook or `socket.io-client`
directly.

| Screen group | Status |
|---|---|
| Tanding admin (`TandingAdmin.tsx`) | v2, role `admin` |
| Tanding dewan (`TandingDewan.tsx`) | v2, role `dewan` |
| Tanding juri (`TandingJuri.tsx`) | v2, role `juri` + judge slot |
| Tanding timer (`TandingTimer.tsx`) | v2, role `timer`, server-authoritative clock |
| Tanding display (`TandingDisplay.tsx`) | v2, role `display` (read-only) |
| Seni tunggal/ganda/regu + admin (`web/src/screens/live/seni/hooks.ts`) | v2 via `useLiveMatch` for every discipline and role; judge-slot changes re-mint the token and reconnect; the legacy `{ payload, connected, emit }` surface is unchanged for the screens |

Migration history: v2 landed beside v1 with no screen changes; tanding adopted
first, then seni through its shared hooks layer. v1 handlers remain only for the
parity fixtures and are deleted in Phase 7 along with `socket.io.min.js`.

Rollback: each screen change is isolated; reverting the screen commit restores
v1 without touching the server.

## 9. Testing

All suites run on the real server + seeded DB where it matters; results from
2026-12-11:

| Suite | Result |
|---|---|
| `bun test` (all 49 files) | **631 pass / 0 fail**, 5 699 assertions, 47.6 s |
| `bun test tests/realtime/v2-chaos.test.ts` | **11 pass / 0 fail**, 11–13 s (deterministic 3×) |
| v2-focused suites (server/token/contract/outbox/token-client/match-state/live-repos) | **103 pass / 0 fail** |

- Contract: zod round-trips and rejected payloads (`tests/realtime/v2-contract`).
- Token: mint/verify, tamper, expiry, role/judge binding (`tests/realtime/v2-token`).
- Client token provider: envelope unwrap, cache, refresh margin (`tests/realtime/v2-token-client`).
- State machine: every transition pair (`tests/shared/match-state`).
- Persistence: version bump isolation, timer round-trip/clear, STRICT rejection (`tests/db/live-repos`).
- Server protocol: real `socket.io-client` — sync, ack, version monotonicity,
  dedupe replay, invalid transition, rate limit, presence, timer persistence,
  out-of-band HTTP broadcasts, shutdown notification (`tests/realtime/v2-server`).
- Chaos (`tests/realtime/v2-chaos`): exactly-once after a lost ack; duplicate
  concurrent delivery; version-gap recovery; timer authority/drift; 10 sockets ×
  10 scores; real client outbox against the server; role/token boundaries; load
  smoke 10 sockets × 100 events (1000 events, ack p95 89 ms on that run — the
  suite asserts correctness, not timing).
- Client outbox unit tests (pure module, no DOM; `tests/realtime/v2-outbox`).
- Gates: `bun test`, `bun run typecheck`, `bun run web:build`.

## 10. Known limits

- **Capability tokens, not auth.** No identity, no per-user attribution. The
  token endpoint sits behind `/api/v2` (so the optional `APP_BASIC_AUTH` gate
  covers it when enabled), but `/socket.io/*` — including `/live` — still
  bypasses that gate (H3), and with the gate off (the default) anyone on the LAN
  can mint any role. Auth/RBAC is the deferred workstream.
- **Single process.** Dedupe, rate limits and presence are in-process; there is
  no Redis/Socket.IO adapter. Two app processes against one SQLite file are
  unsupported.
- **In-memory dedupe.** The idempotency window is lost on restart, and a durable
  `scoring_event` table is not implemented. A retry that spans a process restart
  can re-apply a mutation.
- **In-memory outbox.** The client queue does not survive a page reload/offline
  period; offline queueing is a follow-up.
- **HTTP start peer fan-out.** `match:start` over the socket broadcasts the
  venue-reset peers, but the legacy HTTP `mulai-pertandingan` route broadcasts
  only the target match — a peer reset by that route repaints on its next sync,
  not immediately.
- **v1 retained.** Dual protocol doubles the surface until Phase 7.
- `STALE_VERSION` is reserved in the ack enum but not emitted.

Tracked follow-ups: auth/RBAC, durable idempotency, peer fan-out on HTTP start,
deleting v1 handlers/events (Phase 7), multi-instance adapter if ever needed.

## 11. File map

| Area | Files |
|---|---|
| Contracts / state machine | `shared/live-v2.ts`, `shared/match-state.ts` |
| Persistence | `src/db/schema.ts` (`version` columns, `matchTimer`), `drizzle/0002_legal_rocket_racer.sql`, `src/db/live-repos.ts` |
| Boot migration | `src/server.ts` (`runMigrations` before serving) |
| Server protocol | `src/realtime/v2/router.ts` (namespace, events, acks), `token.ts`, `state.ts`, `broadcast.ts`, `dedupe.ts`, `rate-limit.ts`, `presence.ts`, `index.ts`; wired by `src/realtime/index.ts` |
| Token endpoint | `src/api/routes/live.ts` (registered in `src/api/routes/index.ts`) |
| Out-of-band broadcast callers | `src/http/handlers/tanding.ts`, `src/http/handlers/seni.ts` |
| Client core | `web/src/lib/live/v2/{token,socket,outbox,state,use-live-match,legacy-adapter,index}.ts` |
| Tanding screens | `web/src/screens/live/tanding/**` |
| Seni screens | `web/src/screens/live/seni/**` |
| Tests | `tests/realtime/v2-{contract,token,token-client,server,outbox,chaos}.test.ts`, `tests/shared/match-state.test.ts`, `tests/db/live-repos.test.ts` |
| Docs | this file, `docs/SECURITY.md`, `docs/OPERATIONS.md`, `docs/EVOLUTION_PLAN.md` §5, `docs/EXECUTION_LOG.md` |
