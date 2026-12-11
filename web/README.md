# DigiSilat web — React admin (Phase 2)

React 19 + Vite + TypeScript SPA for every DigiSilat page (admin and arena),
styled with the legacy Bootstrap/AdminKit markup, `/css/app.css` and the
live-screen stylesheets. The Bun server serves the built SPA for every page
GET by default (`REACT_PAGES` can narrow that for dev); Edge.js and jQuery are
gone. Tables use `react-data-table-component` through the shared `DataTable`.

This package is **built here, served by the Bun app**. It does not start an
API server and never talks to a different origin.

## Requirements

- Bun ≥ 1.4 (the repo's runtime; `bun install` also works for this package).

## Commands

```sh
cd web

bun install     # install dependencies (updates web/bun.lock)
bun run dev     # Vite dev server → http://localhost:5173/tournament (base "/")
bun run build   # type-check (tsc --noEmit) then build to web/dist/ (base "/app/")
bun run preview # preview the production build locally
```

Dev proxies `/api`, `/css`, `/fonts` and `/img` to the Bun app
(`DIGISILAT_ORIGIN`, default `http://localhost:3333`), so the SPA uses the same
same-origin paths as production.

## Server switch

Build first (`bun run build`), then start the Bun app with the page enabled:

```sh
REACT_PAGES=tournament bun src/server.ts
```

With that flag, `GET /tournament` returns `web/dist/index.html` (SPA shell)
instead of the legacy Edge view. Everything else under `/tournament/*`
(`/tournament/create`, `/tournament/edit/:id`, `/tournament/activate`,
`/tournament/delete`, `/tournament/save`, …) keeps being served by the legacy
pipeline, so links and forms on the list page still land on the existing
pages/actions. Without the flag the legacy page is served exactly as before.

Assets are always emitted under `/app/assets/*` (absolute URLs), so they load
correctly from `/tournament` — or from any other route the server may hand to
the SPA later.

## Routes

| URL                | Behaviour                                                      |
| ------------------ | -------------------------------------------------------------- |
| `/tournament`      | Tournament list, wrapped in `AdminLayout`.                     |
| `/`                | Client-side redirect to `/tournament`.                         |
| `/app` (`/app/`)   | Phase 1 entry URL; client-side redirect to `/tournament`.      |

There is **no router `basepath`**: the browser URL stays the legacy URL
(`/tournament`), and only the build's asset base is `/app/`.

## Layout

`src/layout/AdminLayout.tsx` is a React port of
`resources/views/layouts/layout.edge`:

- `.wrapper` → `nav#sidebar.sidebar` + `.main` (topbar, `main.content`, footer),
- sidebar items in legacy order: Turnamen; header **Manajemen Data** → Kategori,
  Peserta (collapsible: Tanding, Seni); header **Undian** → Undian Tanding/Seni;
  header **Pertandingan** → Jadwal Tanding/Seni; header **Rekap** → Rekap
  Juara/Medali,
- the Jadwal links only render when the active tournament's
  `jadwal_generated` / `jadwal_seni_generated` flag is `1`; the Rekap header and
  links only render when both are `1`,
- the active item is `pathname.includes(<segment>)` (same rule as the legacy
  `url.includes(...)` template),
- the topbar shows `Turnamen : <nama>` when a tournament is active,
- the hamburger toggles `.sidebar.collapsed` (the class the legacy stylesheet
  uses to slide the sidebar away),
- the Peserta submenu is React state (`collapse show` / `collapse hide`) — no
  Bootstrap JS,
- icons are inline SVG from `feather-icons` (rendered during React render)
  instead of the legacy `<i data-feather>` + runtime `feather.replace()`.

The active tournament comes from the same `GET /api/v2/screens/tournaments`
query the list uses (`is_active === 1`), cached under one react-query key.

## Screen behaviour

`src/screens/TournamentList.tsx` keeps the legacy markup: heading **Turnamen**,
card with a **Tambah Turnamen** link (`/tournament/create`) and **Daftar
Turnamen** title, and `#datatables-turnamen` with columns No / Nama / Tempat /
Waktu / Aktif / 15% actions.

- active row → `badge bg-success` **Aktif**,
- inactive row → `<form method="post" action="/tournament/activate">` with hidden
  `id` + `_csrf`, button **Aktifkan**,
- actions → edit link to `/tournament/edit/<id>`, plus a delete
  `<form method="post" action="/tournament/delete">` (hidden `id` + `_csrf`) only
  for inactive rows,
- both submit forms ask for confirmation with the legacy copy before posting,
- loading (`Memuat…`), empty (`Belum ada turnamen.`) and error states with a
  retry button are kept.

### CSRF

The token is fetched once per page load from `GET /api/v2/csrf`
(react-query, `staleTime: Infinity`), which also sets the signed `csrf-secret`
cookie. The raw token from `{ data: { token } }` is the hidden `_csrf` value;
activate/delete buttons stay disabled until it is available, and a failed
fetch shows an inline warning with a retry action.

## API contract

`GET /api/v2/screens/tournaments`, validated with the zod schema from
`shared/tournament.ts` (`@shared/tournament`):

```json
{ "data": { "tournaments": [
  { "id": 1, "nama": "…", "tempat": null, "waktu": null,
    "is_active": 0, "jadwal_generated": 0, "jadwal_seni_generated": 0 }
] } }
```

`GET /api/v2/csrf` → `{ "data": { "token": "…" } }`.

The API error envelope (`{ "error": { "code", "message" } }`) is surfaced by
`src/api.ts` as an `ApiError`. Schemas are strict: an unexpected field fails the
screen loudly instead of leaking.

## Deferred / known gaps

- **DataTables is not ported yet.** Search, sort, paging and responsive layout
  are deferred: the legacy `/js/datatables.js` is jQuery-based. The list is a
  plain table for now, but keeps the legacy `id`/classes so the widget can be
  re-added without changing the markup contract.
- The sidebar **"Buat Jadwal"** CTAs (legacy jQuery AJAX) are not rendered; the
  Jadwal/Rekap links only appear once schedules exist.
- `/tournament/create`, `/tournament/edit/:id` and the other linked legacy pages
  are still server-rendered. Navigation to them is a full page load.
- The topbar settings dropdown (mobile-only settings icon) has no dropdown JS yet.
- No auth: the `/api/v2` seam is unauthenticated by decision for this phase.

## Layout of the package

```
web/
├── index.html              # SPA shell + legacy /css/app.css
├── package.json
├── tsconfig.json           # strict, react-jsx, @shared/* path alias
├── vite.config.ts          # base serve:/ build:/app/, outDir dist, dev proxy
└── src/
    ├── main.tsx            # QueryClient + RouterProvider
    ├── router.tsx          # code-based routes + / → /tournament redirects
    ├── api.ts              # typed same-origin fetch + zod validation + ApiError
    ├── queries.ts          # tournaments + CSRF react-query hooks
    ├── components/
    │   └── Feather.tsx     # inline-SVG feather icon
    ├── layout/
    │   └── AdminLayout.tsx # legacy admin shell port
    └── screens/
        └── TournamentList.tsx
```

## Verification

```sh
cd web
bun run build        # tsc --noEmit + vite build, output web/dist/
bunx tsc --noEmit    # types only
```
