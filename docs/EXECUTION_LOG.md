# Execution log — Bun rewrite

Append-only record of phase gates and evidence. Each entry: date, phase, what
landed, the exact gate command(s) and the result. Unverified claims do not go here.

## 2026-12-10 — P0.1 legacy move + oracle re-baseline

- `git mv` of the Adonis app into `legacy/`; `public/`, `resources/views/`,
  `templates/`, `exported/` stay at the repo root and are shared by symlinks
  (`legacy/public -> ../public`, etc.).
- Harness updated (`Dockerfile`, `entrypoint.sh`, `prepare-app.sh`, `capture*.{sh,js}`,
  `seed-db.sh`) to app root `/app/legacy` and `/work/legacy`.
- Gate: `scripts/legacy-harness/capture.sh --rebuild` → **every fixture hash
  identical** to the pre-move capture (only `meta.json` changed: git sha +
  `app_root: /app/legacy`). Native Node 14 oracle still boots.

## 2026-12-10 — P0.3 Edge view adapter

- `src/views/index.ts` renders the frozen templates with `edge.js@1.1.4` on Bun,
  factory `createRenderer({viewsRoot})`, legacy helpers
  `style/script/route/csrfField/range/lowerCase`, per-request locals
  (`csrfToken`, `url`, `activeTournament`) resolved above globals.
- Gate:
  - `GET /` rendered from the seed DB → **byte-identical** to
    `fixtures/legacy/http/index/body.html` (7,761 B, `tests/views/index-parity.test.ts`).
  - No-active-tournament page → byte-identical to a new oracle capture
    (`tests/views/fixtures/index-no-tournament.html`); confirmed against the live
    legacy app that the `Turnamen : undefined` badge quirk is real.
  - Helper markup conformance + all 46 templates render
    (`tests/views`, 53 tests, 0 fail).
  - `bun run typecheck` clean.

## Pending

P0.2 HTTP core · P0.4 realtime · P0.5 exports · P0.6 verification harness ·
P1 data layer — in flight (see team board).
