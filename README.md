# DigiSilat

Pencak Silat tournament management and live scoring (Tanding and Seni).
Bun + Elysia + SQLite + Socket.IO + React. The rewrite plan and its status are in [docs/PLAN.md](docs/PLAN.md).

## Run

```sh
bun install && bun run web:install
bun run web:build
APP_KEY=any-long-random-string bun run dev   # http://localhost:3333
```

| Variable | Default | Purpose |
|---|---|---|
| `APP_KEY` | required | Signs the judge and display links. |
| `HOST` / `PORT` | `0.0.0.0` / `3333` | Listen address. |
| `DB_PATH` | `data/digisilat.sqlite` | SQLite file. |
| `APP_BASIC_AUTH` | empty | Optional shared password as `user:pass`. |

## Test

```sh
bun test            # rules and live recovery
bun run test:e2e    # browser run (Flashwright), needs web:build first
```
