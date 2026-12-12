# Rewrite evidence

Phase 0 source checklists cover [admin and results](admin.md), [Tanding](tanding.md) and [Seni](seni.md). The original at 5ab4049 was inspected from Git. It was not started with historical data. Use the six-person Tanding example for report acceptance. Small brackets and Seni rankings are separate decisions.

## Phase 1 verification

Run with APP_KEY configured. Use a fresh temporary path for DB_PATH when starting manually. The native script defaults to data/native.sqlite if DB_PATH is unset. The original start command remains available because the native listener omits older print, download and controller actions.

```sh
bun run web:build
bun run typecheck
DB_PATH=:memory: bun test tests/modules/native.test.ts tests/modules/logo-browser.test.ts tests/modules/tournament-data.test.ts tests/domain/admin/tournament.test.ts
bun run native
```

Require both Chromium cases to run. A skip leaves browser acceptance open. The subprocesses create disposable SQLite databases. The browser helper isolates uploads and exports.

- Native listener tests cover migrations, API errors, CSRF, SPA, static assets and the Socket.IO handshake. Live scoring and recovery remain unverified.
- Chromium checks cover validation, logo upload/keep/replace, cancel, two tournaments, switching the active tournament with an open edit form, stale deletion, sample data, clear, delete and reload.
- Domain tests cover data isolation and rollback when sample insertion or clearing fails.

Two explicit changes from the original list are **Isi contoh** and **Kosongkan**. The approved plan includes both operations. Each requires confirmation. Sample data is fictional and restricted to empty tournaments. Clearing resets schedule settings and keeps the tournament. Deletion of an active tournament is rejected even if a stale tab still shows the button.

Phase 2 starts with the registration checklist. Check tournament identity on each write, including a tab left open while the active tournament changes. Reuse the empty browser setup. Keep the old live scoring rules unresolved until the decisions in the discipline checklists are reviewed.
