# Security model — DigiSilat (Bun rewrite)

Status: documents the **current** implementation on branch `rewrite`. It is not a
claim that the app is internet-facing hardened; this app is designed for a trusted
tournament LAN and carries the legacy product's deliberate "no authentication"
decision. The hardening below fixes real legacy vulnerabilities without changing
the frozen UI. The backlog at the end lists what must happen before exposure
beyond a trusted network.

Related: [`REWRITE_PLAN.md`](REWRITE_PLAN.md) §2/§6, [`OPERATIONS.md`](OPERATIONS.md),
system audit [`audit/01-http-routes.md`](audit/01-http-routes.md),
[`audit/07-assets-io-ops.md`](audit/07-assets-io-ops.md).

---

## 1. Deployment assumptions

- One Bun process, one SQLite file, one tournament organisation.
- The app is served on a **trusted LAN** (arena Wi-Fi / wired), normally behind a
  reverse proxy that terminates TLS.
- Scoring tablets/phones and admin browsers are on the same origin as the app
  (no CORS was ever enabled: legacy `origin:false`).
- The `users` table exists in the schema but is empty; there is **no login, no
  roles, no per-user attribution** (legacy parity). Realtime v2 mints
  role/match/judge capability tokens for the live screens — capabilities, not
  identities (T15).
- Exports (`XLSX`/`DOCX`/`PDF`) are generated in-process; PDF uses a local
  Chromium.

If any of these is false (public internet, untrusted users, multi-tenant, hostile
LAN), apply §6 first.

---

## 2. Assets and trust boundaries

| Asset | Why it matters |
|---|---|
| Tournament/participant/score DB (`data/digisilat.sqlite`) | Integrity is the product: wrong scores/brackets change medals. |
| Live score screens (juri/dewan/timer/display) | Accept scores over Socket.IO without per-user auth. |
| Admin routes (CRUD, draw generation, schedule resets, tournament deletion) | Destructive, unauthenticated. |
| `exported/` + `public/uploads/` files | Generated documents and user logos; must not become an arbitrary file-read surface. |
| `APP_KEY` | Signs the CSRF cookie and the realtime v2 capability tokens (HMAC-SHA256). Leakage lets an attacker forge the CSRF secret cookie and mint `/live` tokens. |
| Chromium subprocess (PDF export) | Loads a URL; must not become an SSRF pivot. |

Trust boundaries: the browser ↔ Bun HTTP/Socket.IO listener; Bun ↔ SQLite file;
Bun ↔ filesystem; Bun ↔ Chromium (for PDF).

---

## 3. Threat model (current implementation)

| # | Threat / adversary | Vector | Mitigation in this build | Residual risk |
|---|---|---|---|---|
| T1 | LAN attendee or any client | Direct access to unauthenticated admin routes | None by default (legacy parity). Optional `APP_BASIC_AUTH=user:pass` gate is enforced when set (`src/http/basic-auth.ts`, constant-time compare, 401 + `WWW-Authenticate`); a reverse proxy with real RBAC is still recommended. | Full admin power for anyone who can reach the port when the gate is off. **P0 (mitigated by the optional gate)** |
| T2 | Malicious web page visited by an admin | CSRF against POST routes | Double-submit CSRF: `_csrf` form field / `x-csrf-token` header verified against `APP_KEY`-signed `csrf-secret` cookie; constant-time compare (`src/http/csrf.ts`). `SameSite=Lax`. | No per-session rotation; token is JS-readable by design (frozen UI). |
| T3 | Malicious link / `<img>` | State-changing **GET** routes kept for frozen UI compatibility | Same-origin guard on the 9 GET-side-effect routes (`src/http/guards.ts`): `Sec-Fetch-Site` must be `same-origin`/`none`, and `Origin`/`Referer` (when present) must equal the request origin. | A same-origin XSS or a tool that strips both headers; legacy UI requires GET links. |
| T4 | Internet user | `GET /file/download?filename=…` arbitrary file read | Only `exported/*.{xlsx,docx,pdf}` and `public/uploads/*` by basename (`src/domain/undian.ts#resolveDownloadTarget`); path traversal rejected. | None known. |
| T5 | Internet user | PDF `printed_url` SSRF (legacy fetched any absolute URL, including internal services) | Only same-origin `/…` paths accepted (`src/http/handlers/tanding.ts`); anything else is `400`. | Chromium still renders same-origin pages only. |
| T6 | Internet user | Winner-announcement open redirect (`url` form value) | Redirect target restricted to relative same-origin paths, else `/` (`src/http/handlers/tanding.ts`). | None known. |
| T7 | Internet user | Path traversal / dotfile read through static serving | `src/static/` rejects `..`, encoded separators, NUL, backslashes, dotfiles, directories and `/favicon.ico`; resolves under `public/` or `public/uploads` only. | None known. |
| T8 | Attacker uploading a logo | Stored XSS via upload (SVG/HTML) | Upload allow-list is MIME **category** `image/*` (legacy contract), 10 MB max; files are served with an exact content type under `/uploads/`. | `image/svg+xml` is accepted and, if navigated to directly, can execute script in the app origin; static responses intentionally mirror legacy headers (no added `nosniff` on static files). **P1** (magic-byte sniff + reject SVG). |
| T9 | Any client | SQL injection via `:halaman`, `type`, ids | Route params validated/whitelisted; DB access uses Drizzle parameter binding; unknown `:halaman` is 404. | None known. |
| T10 | Any client | Crash/DoS via oversized or malformed bodies | Body parser limit 20 MB, per-file 10 MB, parse errors → 400; malformed sockets are ignored/clamped. | No rate limits; score spam and export flooding are still possible. **P1** |
| T11 | Internet user | Information disclosure through error pages | Production error pages are minimal HTML; stack traces only in server logs (`src/http/response.ts`). | Logs may contain request details; protect log access. |
| T12 | Attacker with filesystem write or `APP_KEY` | Forged CSRF cookie / DB tampering | Filesystem permissions (Docker non-root UID 1000, DB on a private volume); APP_KEY supplied at runtime. | No encryption at rest; host/volume compromise is game over. |
| T13 | MITM on the LAN | Sniffing cookies/traffic (HTTP) | None in the app; no `Secure` cookie flag because LAN deployment is HTTP. | Credentials/CSRF token observable on plain HTTP. **P1** (TLS + Secure). |
| T14 | Malicious document consumer | XLSX/DOCX/PDF content injection | Templates are fixed and data is written through the export libraries; filenames are legacy-shaped. | Formula/CSV-style injection not applicable to XLSX cells here; review if free-text exports are added. |
| T15 | Any client on the LAN | Forged or mis-scoped realtime writes (score/round/timer/announcement) | Realtime v2 `/live` requires a signed capability token: `base64url(claims).HMAC-SHA256(APP_KEY)`, 8 h expiry, verified with `timingSafeEqual`; claims bind `matchId` + `type` + `role` (+ `judgeNo` for `juri`). Role rights, judge binding and token-vs-payload match binding are enforced server-side; mutations are versioned, deduped by `eventId` and rate-limited (20/s, burst 40). `src/realtime/v2/token.ts`, `router.ts`, `src/api/routes/live.ts`. | **Not authentication:** `GET /api/v2/live/token` has no identity check of its own (only the optional Basic Auth gate covers `/api/v2`), and `/socket.io/*` — including `/live` — bypasses that gate (H3). With the gate off (the default) anyone on the LAN can mint a token for any role/match; no identity/attribution. **P0 — auth workstream** |

---

## 4. Hardening implemented (with code references)

1. **Arbitrary file read removed** — `GET /file/download` resolves a basename
   under exactly two roots and 404s otherwise:
   `src/domain/undian.ts` (`resolveDownloadTarget`), handler in
   `src/http/handlers/undian.ts`.
2. **SSRF removed** — PDF export accepts only a same-origin path:
   `src/http/handlers/tanding.ts` (`export-pdf` / `printed_url` validation),
   `src/exports/pdf.ts` (always closes the browser, 30 s timeout).
3. **Open redirect removed** — `pengumuman-pemenang-baru` redirect is limited to
   same-origin relative paths: `src/http/handlers/tanding.ts`.
4. **CSRF** — double-submit token (`_csrf` / `x-csrf-token`) verified against an
   HMAC-signed `csrf-secret` cookie; constant-time comparison; rejected POSTs get
   `403`: `src/http/csrf.ts`, `src/app.ts` (`dispatch`).
5. **Same-origin guard for GET-side-effect routes** — `Sec-Fetch-Site` +
   `Origin`/`Referer` check: `src/http/guards.ts`; list in
   `SAME_ORIGIN_GET_ROUTES`.
6. **Static hardening** — traversal/dotfile guards, no extension fallback, exact
   legacy content types and cache/ETag semantics: `src/static/index.ts`. Shield
   headers (`X-Frame-Options`, `nosniff`, …) are added to routed responses in
   `src/http/response.ts`, exactly as Adonis applied them after its Static
   middleware (static files keep the legacy header set).
7. **No stack traces in responses** — minimal HTML error page, details logged:
   `src/http/response.ts`, `src/app.ts` (`onError`).
8. **Data-integrity as a security property** — scores are normalised rows written
   inside SQLite transactions (concurrent judge writes cannot drop or reorder
   another judge's entry); socket broadcasts go to the room derived from the
   payload's match id, and refresh matches rooms exactly:
   `src/domain/tanding-live.ts`, `src/domain/seni-live.ts`,
   `src/realtime/handlers.ts`.
9. **Single active tournament invariant** — partial unique index
   (`ux_tournament_active`) in `src/db/schema.ts` prevents two active tournaments
   (which legacy's `TournamentHelper` silently mishandled).
10. **Container hardening** — non-root `bun` user (UID 1000), production
    dependency install from the committed lockfile, only `data/`, `exported/`,
    `public/uploads/` writable: `Dockerfile`.
11. **Optional Basic Auth gate** — `APP_BASIC_AUTH=user:pass` enables a
    constant-time `401 + WWW-Authenticate` gate before static files, `/api/v2`
    and the route table: `src/http/basic-auth.ts`, `src/app.ts`. It is off by
    default and does not cover Socket.IO (H3).
12. **Realtime v2 capability tokens** — `GET /api/v2/live/token` mints
    `base64url(claims).HMAC-SHA256(APP_KEY)` (8 h) binding `matchId`/`type`/
    `role` (+ `judgeNo` for `juri`); the `/live` handshake verifies it with
    `crypto.timingSafeEqual`, and role rights, judge binding and
    token-vs-payload match binding are enforced from the signed claims, never
    from event data (`src/realtime/v2/token.ts`, `router.ts`,
    `src/api/routes/live.ts`). These are **capabilities, not login** (T15).
13. **Realtime protocol integrity** — atomic per-match `version` (stale-frame
    drop + gap resync), in-memory 10-minute `eventId` dedupe, per-socket token
    bucket (20/s, burst 40), an explicit match state machine, and a persisted
    `match_timer` so reloads/reconnects cannot reset the clock: `shared/live-v2.ts`,
    `shared/match-state.ts`, `src/realtime/v2/`, `src/db/live-repos.ts`.

---

## 5. Deliberately unchanged (accepted legacy behaviour)

- **No authentication / authorisation / audit trail.** Legacy's `users` table is
  empty and its auth middleware was commented out. Adding login/RBAC is a
  product change (React would make it possible, but it is not scheduled) —
  explicitly out of scope. Use a network ACL or an authenticating reverse proxy.
- **Realtime v2 tokens are capabilities, not sessions.** They bind a screen to
  a role/match/judge and stop accidental cross-match/cross-role writes, but they
  carry no identity and the minting endpoint is unauthenticated. Do not treat a
  valid `/live` token as proof of who the user is.
- **State-changing GET routes remain GET.** 9 routes from the legacy UI
  (`undian/lock`, resets, generate-jadwal*, category delete, tournament seed,
  delete-data) are kept because the React draw screens still render them as
  plain `<a href>` links. They get no CSRF token; the same-origin guard is the
  only protection. Converting the UI to POST+CSRF is tracked as remaining work.
- **CSRF is double-submit, not server-side sessions.** The legacy session was
  never written; the cookie is a signed CSRF secret, readable by JS because the
  SPA fetches the token from `GET /api/v2/csrf` and must send it back.
- **No CSP.** Legacy shield shipped empty CSP directives; a policy would still
  need an audit of the SPA bundle, the kept legacy CSS and the print pages.
- **No `Secure`/`HttpOnly` CSRF cookie, no HSTS.** LAN deployment is HTTP; set
  these at the reverse proxy once TLS exists.
- **No CORS headers.** Legacy had `origin:false`; keeping it avoids exposing the
  JSON/socket API cross-origin.
- **Flash messages are dead.** Legacy never wrote the session flash; the rewrite
  keeps the markup but does not invent messages.

---

## 6. Prioritised backlog

### P0 — before any exposure beyond a trusted LAN

1. **Authentication + RBAC** using the existing `users` table (login, session,
   role separation: admin vs juri/dewan). This is a UI/product change; scope it
   separately from parity work.
2. **`APP_BASIC_AUTH` coverage** — the gate is implemented
   (`src/http/basic-auth.ts`, applied in `src/app.ts` before static, `/api/v2`
   and the route table), but it does **not** cover `/socket.io/*`
   (`src/server.ts` hands those requests to the engine first — H3), and the
   Docker `HEALTHCHECK` still calls `/` and treats the resulting 401 as
   unhealthy (H4). Realtime v2 `/live` handshakes are capability-token-checked,
   but with the gate off (default) anyone on the LAN can mint a token from
   `/api/v2/live/token`; and the socket branch still bypasses the gate. Fix both
   before relying on the gate for an exposed deployment.
3. **Rate limiting / abuse control** per IP and per CSRF cookie on POST,
   `/file/download`, export endpoints and Socket.IO events (`input-skor`,
   timer commands). Realtime v2 already enforces a per-socket token bucket
   (20/s, burst 40), but connection and token-minting volume is unthrottled.
   Consider an allowlist of scoring-device IPs for socket auth.
4. **Audit log** (who/what/when, append-only) for destructive operations
   (tournament delete/seed, draw generation, score overrides, winner
   announcements). No per-user identity exists yet, so start with IP + event.
5. **TLS** at the edge and `Secure` cookie flags; never expose port 3333 directly.

### P1 — hardening follow-ups

6. **Upload content validation**: magic-byte/decode check (not just the
   multipart `Content-Type`), reject `image/svg+xml` (stored XSS), normalise
   filenames to ASCII, write atomically, delete replaced logos on commit.
7. **CSP** (start report-only): audit inline scripts in the frozen templates and
   the source-less bundles; add `frame-ancestors 'none'` which `X-Frame-Options:
   DENY` already approximates.
8. **Server-side CSRF secret rotation** (rotate per deploy/session; invalidate on
   logout once auth exists).
9. **Export retention/cleanup**: `exported/` grows forever and `/file/download`
   can fetch any old file by name; add a retention job and unguessable names or
   short-lived tokens.
10. **Dependency hygiene**: `bun audit`/Dependabot on the committed lockfile;
    pin/verify the Chromium binary; track `@socket.io/bun-engine` (young project).
11. **PDF concurrency cap** (queue) so a burst of export requests cannot exhaust
   memory/CPU.

### P2 — production maturity

12. **Multi-instance Socket.IO adapter** (e.g. Redis) if the app is ever scaled
    beyond one process; SQLite + single process is the current contract.
13. **Structured logs / request ids / metrics** (currently stdout via
    `console.log`) and alerting on 5xx, health failures, import failures.
14. **Backup encryption + off-host storage** and documented restore drills
    (see `docs/OPERATIONS.md`).
15. **Secret management** (APP_KEY injected from a secret store, not an image
    default); remove the development default in production images.
16. **WAF / reverse-proxy rules** for the legacy URL surface (path traversal,
    oversized bodies, suspicious file names).

---

## 7. Operator checklist

- [ ] App is only reachable from the tournament LAN or via an authenticating,
      TLS-terminating reverse proxy.
- [ ] `APP_KEY` is unique, random (32+ chars) and not the Docker default.
- [ ] `data/` volume permissions are restricted to the container user; backups
      are encrypted and stored off the host.
- [ ] Container runs as the unprivileged `bun` user (no `--privileged`,
      no Docker socket mount).
- [ ] `docker inspect` health is `healthy`; logs are monitored for
      `[http] unhandled error`.
- [ ] Chromium (if installed for PDF) is only reachable from the app process;
      PDF export is restricted to same-origin paths.
- [ ] Uploads directory is monitored/limited in size; SVGs are not accepted from
      untrusted users until P1 item 6 lands.
