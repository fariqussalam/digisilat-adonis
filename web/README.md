# DigiSilat web — React SPA (Phase 1 pilot)

Standalone React 19 + Vite + TypeScript SPA. This is the Phase 1 pilot: one
read-only screen (tournament list) rendered from the JSON API, styled with the
legacy Bootstrap 4 markup and stylesheet. The existing Bun/Elysia server keeps
serving the legacy app; the lead wires `web/dist/` under `/app/`.

## Requirements

- Bun ≥ 1.4 (the repo's runtime; `bun install` also works for this package).

## Commands

```sh
cd web

bun install     # install dependencies (creates web/bun.lock)
bun run dev     # Vite dev server on http://localhost:5173/app/
bun run build   # type-check (tsc --noEmit) then build to web/dist/
bun run preview # serve the production build locally
```

## Integration contract (what the server must honour)

This package is **built here, served by the Bun app**. It does not start a
server, and it never talks to a different origin.

- **Served at `/app/`** — `vite.config.ts` sets `base: '/app/'`, so emitted
  asset URLs are absolute (`/app/assets/*.js`, `/app/assets/*.css`) and
  `dist/index.html` must be returned for app routes under `/app/` (SPA
  fallback). TanStack Router is configured with `basepath: '/app'`; the bare
  `/app` URL (also served by the Bun handler) is canonicalised to `/app/` on
  boot, so both entry URLs work.
- **API on the same origin** — the screen fetches
  `GET /api/v2/screens/tournaments`. No CORS, no API base URL env var: the
  browser resolves the relative path against whatever origin served the SPA.
- **Stylesheet served by the same origin** — `index.html` loads
  `/css/app.css` (the legacy stylesheet from `public/css/app.css`, including
  Bootstrap 4). The pilot does not bundle or re-theme Bootstrap.
- **Response contract** — the payload is validated with the zod schemas in
  `shared/tournament.ts`, imported through the `@shared/*` alias:
  `{ data: { tournaments: [{ id, nama, tempat, waktu, is_active }] } }`.

### Development

`bun run dev` proxies `/api` and `/css` to the Bun app so the dev server uses
the same paths the build will use in production. The target defaults to
`http://localhost:3333` (the repo's `PORT`); override it with
`DIGISILAT_ORIGIN=http://host:port bun run dev`.

## Layout

```
web/
├── index.html              # SPA shell + legacy stylesheet link
├── package.json
├── tsconfig.json           # strict, react-jsx, @shared/* path alias
├── vite.config.ts          # base /app/, outDir dist, @shared alias, dev proxy
└── src/
    ├── main.tsx            # QueryClient + Router provider
    ├── router.tsx          # code-based route tree (root + /)
    ├── api.ts              # typed same-origin fetch + zod validation
    └── screens/
        └── TournamentList.tsx
```

## Screen behaviour

`TournamentList` renders the legacy card/table with columns `No`, `Nama`,
`Tempat`, `Waktu`, `Status` (`Aktif` when `is_active === 1`, otherwise `Tidak`)
and handles the three explicit states:

- loading — `Memuat…`
- empty — `Belum ada turnamen.`
- error — `Gagal memuat data.` with a retry button
