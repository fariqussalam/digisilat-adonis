# DigiSilat

Run Tanding and Seni tournaments from a browser. Bun serves React, the Elysia API and Socket.IO on one port. SQLite stores the tournament and scores.

## Run locally

Install Bun, then run these commands from the repository root.

```sh
bun install --frozen-lockfile
test -f .env || cp .env.example .env
```

Replace the example `APP_KEY` in `.env` with a unique random key. Keep it stable across restarts. Use `bun run dev` during development or `bun start` to run without file watching. Open [DigiSilat](http://localhost:3333). Refresh the browser after editing React files.

The server creates the SQLite file and applies migrations on startup. The default database is `data/native.sqlite`. Set `DB_PATH` to use a different file. To try fictional tournaments, run `bun run db:seed` on an empty database.

By default the server listens on `0.0.0.0:3333`. Set `HOST=127.0.0.1` for this computer only. For multiple devices, use a trusted network and open the server's address on each device. `APP_BASIC_AUTH=user:password` enables a shared password for API and live requests. The app has no individual accounts.

## Run a tournament

1. Choose **Tambah Turnamen**, save and open the tournament by name. Each tournament has its own URL.
2. Add kontingen, kelas and kategori seni under **Kategori**. Add athletes and officials under **Peserta**.
3. Choose **Undian Tanding** or **Undian Seni**, run the draw and check it before locking. Excel downloads support 2–50 Tanding entrants.
4. Open **Jadwal Tanding** or **Jadwal Seni**. Generate the schedule and assign matches or performances to arenas or pools. Open the arena and use **Mulai**.
5. Open the judge, dewan and display pages on the relevant devices. Use **Pengumuman Pemenang** for Tanding and **Pengumuman Skor** for Seni.
6. Check **Rekap Juara**, **Rekap Medali** and **Rekap Medali Seni**. Use **Cetak** and the browser's Save as PDF option for printouts. Check for provisional results before publishing medal totals.

## Verify

```sh
bun test
bunx --bun playwright install chromium
bun run test:e2e
```

The browser suite uses Flashwright and requires Chromium's system libraries. Tests create disposable databases. `bun run verify` runs TypeScript, domain and realtime tests, and browser tests. Set `E2E_WORKERS` to adjust browser concurrency.

See [the rewrite plan](docs/PLAN.md) for competition rules and open questions.
