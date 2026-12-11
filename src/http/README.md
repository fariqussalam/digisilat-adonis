# HTTP core — handler integration guide

`src/app.ts` mounts the **server-side slice** of the frozen route table from
`src/routes/manifest.ts` and dispatches each request to a handler registered
under the legacy `Controller.action` name. Page GETs are served by the React SPA
(all page patterns by default, see `src/http/react-manifest.ts`), so only POST
actions and the server-only GETs (downloads, prints, JSON actions, state-changing
GETs) are mounted. The manifest itself stays the frozen name/path table used by
`ctx.route('Controller.action')` redirects. **Add files under
`src/http/handlers/` only**; `src/app.ts` auto-discovers every `*.ts` file there
at boot (recursively) and imports it, so no wiring change is needed and write
scopes stay disjoint.

```ts
// src/http/handlers/tournament.ts
import { registerHandler } from '../registry'

registerHandler('TournamentController.save', async (ctx) => {
  if (!ctx.activeTournament) return ctx.redirect('/tournament')
  createTournament(...)
  return ctx.route('TournamentController.index')
})
```

Missing handlers answer `501 Not Implemented: Controller.action` (plain text,
server-side log line) — never a 500. Tests may replace a handler by calling
`registerHandler` again (last wins).

## Context (`src/http/context.ts`)

| Member | Legacy equivalent |
|---|---|
| `ctx.request`, `ctx.method`, `ctx.path`, `ctx.url` | request / `request.url()` (path + query) |
| `ctx.params` | route `:params` |
| `ctx.query` | `request.get()` (`x[]`/repeated keys become arrays) |
| `ctx.body` / `ctx.form` | `request.body` **after** `ConvertEmptyStringsToNull` (`''` → `null`, arrays untouched) |
| `ctx.rawBody` | body before empty-string normalisation |
| `ctx.files` + `ctx.file(name, {types, size})` | `request.file(name, {types:['image'], size:'10mb'})` → `UploadedFile` or `null` |
| `ctx.input(name)` / `ctx.get(name)` / `ctx.only([...])` / `ctx.all()` | `request.input/get/only/all` (only/all merge query + body, body wins — audit 01 risk 30) |
| `ctx.cookies`, `ctx.cookie(name)` | parsed `Cookie` header |
| `ctx.csrfToken`, `ctx.csrfField()` | shield token / `csrfField()` |
| `ctx.activeTournament` | `TournamentHelper` result — **may be `null`**; never dereference `.id` unguarded |
| `ctx.flash` | legacy flash bag, always `{message:null,error:null}` (never written) |
| `ctx.setCookie(name, value, opts)` | queue a `Set-Cookie` on the final response |

Response helpers: `ctx.html`, `ctx.json`, `ctx.text`, `ctx.redirect(location)` /
`ctx.route(name, params)` (both **302**, Adonis parity), `ctx.notFound`,
`ctx.forbidden`, `ctx.download(data, {filename})`, `ctx.streamFile(path, {...})`.

Handler return values may also be a `Response`, a string (HTML), or one of
`{json}`, `{redirect}`, `{html}`, `{text}`; `void` is an empty 200.

## Middleware the dispatcher already applies

- POST (and any future PUT/DELETE) requires a CSRF double-submit token: signed
  `csrf-secret` cookie (`HMAC-SHA256(secret, APP_KEY)`) + `_csrf` field or
  `x-csrf-token` header → **403** otherwise. Forms already carry `_csrf`.
- The nine state-changing **GET** routes (`docs/audit/01-http-routes.md` §13.5)
  are rejected with **403** when `Sec-Fetch-Site`/`Origin`/`Referer` is
  cross-site (`src/http/guards.ts`). Ordinary GET pages are unaffected.
- Body parsing: urlencoded/multipart/JSON, 20 MB body limit, 10 MB + image-only
  per-file validation via `ctx.file()`.
- Shield headers on every response (`X-Frame-Options: DENY`, nosniff, noopen,
  `X-XSS-Protection`), no CSP; HTML/JSON charset contracts; static assets are
  served before routes with legacy content types + ETag/304
  (`src/static/index.ts`).

Keep URLs, field names, redirect targets and content types exactly as legacy for
the mounted server-side routes. Run `bun test tests/http` and
`bun run typecheck`.
