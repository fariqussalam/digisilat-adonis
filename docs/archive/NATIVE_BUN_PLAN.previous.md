# DigiSilat native Bun and TypeScript migration

## Assignment for DSH

Read AGENTS.md and this file. Start at the first unfinished phase unless given a narrower assignment. Implement in order, one user workflow at a time. Verify each phase before advancing. Keep a short progress log in docs/NATIVE_BUN_PROGRESS.md so another session can resume. Do not invoke other agents. Leave final acceptance to the maintainer.

The goal is for a new developer to trace a tournament action from the React screen to one typed Elysia endpoint and the business operation it runs. A successful action should update the screen without a document reload. The tournament must remain usable between phases.

### Decisions and boundaries

- Keep Bun, strict TypeScript, Elysia, bun:sqlite, Drizzle, React, Vite, TanStack Router and Query. Keep Socket.IO /live v2. A transport rewrite, visual redesign and Go migration are outside this plan.
- Keep working page URLs, Indonesian wording, permissions, database compatibility, printed output, uploaded assets and exported filenames. Record external consumers before changing any HTTP or socket contract. Keep a narrow adapter for a verified consumer until migrated.
- Preserve tournament rules and observable outcomes. Redirects, controller names, hidden fields and swallowed errors are implementation choices. Document intentional changes and their tests. If a rule is unclear, show a failing example and seek a decision before changing that rule.
- Prefer existing working code. A feature may keep a screen-specific read if it prevents unnecessary round trips. Avoid a generic repository, second router, global state store or new form library without a demonstrated need.
- Use the smallest reversible change. Never dual-write. Keep old and new entry points calling the same operation during cutover. Avoid schema changes unless necessary. For any required migration, test upgrade and recovery on a disposable copy first.

## Phase 0 — Establish the baseline

**Goal** Know what must survive and what can disappear.

1. Record the starting revision, working tree, installed versions and baseline results. Inspect tests/setup.ts and database configuration before running tests. Use isolated SQLite and temporary upload/export directories. Never point tests at an operator's files.
2. Trace src/server.ts, src/app.ts, src/api/index.ts, src/routes/manifest.ts, src/http/handlers, web/src/router.tsx, web/src/queries.ts and web/src/lib/mutations.ts. Compare mounted routes against actual callers, scripts and tests. Treat older docs as historical. The old app was removed and legacy/fixtures remains.
3. In the progress log inventory each workflow with its current URL and verb, caller, guards, data effects, expected result, replacement, test and retirement status. Include state-changing GETs, redirects, downloads, imports, print views, socket namespaces and active tournament dependencies.
4. Capture missing behavior tests before changing it. Separate business assertions from tests that only check a legacy wire format. Record pre-existing failures and skipped suites.

**Exit** Every mounted action has a disposition or a named uncertainty. A second developer can reproduce the baseline and identify the first pilot workflow.

## Phase 1 — Establish the HTTP boundary

**Goal** Prove one request can use Elysia directly while existing screens still work.

1. Mount a tournament list read as an Elysia route under /api/tournaments. Reuse its current query. Trace the early handleApi interception and SPA fallback. Ensure the new route actually reaches Elysia, old screen APIs still work and unknown API requests return JSON errors.
2. Apply authentication, CSRF on unsafe cookie-authenticated requests, origin checks, body limits and active tournament resolution where required. Check actual hook scope and order. Tournament setup must work with no active tournament. Keep static serving, Socket.IO upgrades and downloads intact.
3. Define schemas for params, body and responses. Return stable error codes with optional field errors. Map invalid input, forbidden access, missing records, conflicts and unexpected failures distinctly. Keep stack traces and SQL out of responses.
4. Try Eden Treaty with a type-only app import. Check inference for success and error responses, web build, credentials and CSRF. If it pulls server code into the browser or loses useful types, document the evidence and use a small typed fetch client with shared schemas. Keep one client path.

**Exit** Exercise the real Bun entry point and isolated route tests. Verify valid, unauthenticated where protected, malformed, unknown and wrong-method cases. Prove type checking catches an incompatible response or input. Confirm the old UI and /live still connect.

## Phase 2 — Complete tournaments as the reference feature

**Goal** An operator can manage tournaments without legacy form submission or full-page reloads.

1. Start with create. Trace TournamentCreate.tsx → submitLegacyForm → TournamentController.save → src/domain/tournament.ts. Add POST /api/tournaments accepting nama, tempat and waktu. Verify actual date and empty-value semantics against fixtures. Validate on the server, return 201 with the created row and display actionable errors without losing input.
2. Share create/edit fields. Use a Query mutation for pending, failure and success. Prevent duplicate clicks, avoid blind retries of writes, invalidate the affected queries after success and navigate with Router. Use Link for internal page changes. Keep ordinary browser downloads.
3. Add detail, edit, activation, seed, clear-data and delete operations. Use PATCH for edits, DELETE for deletion and explicit POST commands for activation and seeding. No GET may change data after cutover. Confirm destructive actions and distinguish clearing children from deleting the tournament.
4. Represent logo keep, replace and remove explicitly. Test multipart limits, invalid files and failed DB writes. Keep the old file until replacement succeeds. Preserve the existing activation transaction and database uniqueness constraint.
5. Scope query keys by tournament ID. On activation refresh the active tournament and dependent data. Ensure stale responses and open forms cannot write tournament A's data into B. Test a second browser tab changing the active tournament.
6. Prefer src/modules/tournaments for routes and schemas and web/src/features/tournaments for query options, mutations and shared UI. Reuse existing domain functions. Remove superseded handlers and helper calls once all callers are accounted for.

**Exit** Exercise list → create → edit → activate → reload → clear → delete in a browser on disposable data. Verify persisted rows, failed validation, rejected CSRF, missing IDs, duplicate clicks, failed transaction rollback and stale-tab protection. Document the resulting example files for later phases.

## Phase 3 — Categories, participants and officials

**Goal** Apply the proven pattern to registration without changing eligibility or group membership.

- Migrate kategori first, then individual Tanding, Seni groups and officials. Inspect PesertaForm, PesertaGroupForm, submitGroupForm and usePesertaDelete. Replace encoded field conventions with typed inputs and explicit IDs.
- Verify category ownership, required fields, member order and existing eligibility rules. Save group changes atomically. Return errors against the relevant member. Preserve search, filters, pagination and browser back behavior.
- Migrate uploads and imports found in the inventory. Preserve the established partial-success or rollback policy. Refresh dependent counts and lists after writes.

**Exit** Test valid and invalid registrations, cross-tournament IDs, failed group edits, deletion with dependents and upload failures. Compare persisted membership and visible lists with baseline fixtures. No migrated screen calls legacy mutation helpers.

## Phase 4 — Draws and schedules

**Goal** Preserve competition outcomes while making each change explicit and safe to retry.

- Separate bracket and pool calculations from HTTP and persistence. Use controlled randomness in tests. Keep BYE placement, advancement, grouping and match numbering consistent with docs/BYE_TEMPLATES.md and fixtures.
- Migrate draw, regeneration, ordering and scheduling actions from the inventory. Check affected matches before replacement. Preserve completed results and live match references. Reject stale conflicting edits. Use one transaction for each multi-row change.
- Refresh bracket, pool, arena and schedule queries after successful writes. Handle conflict responses by showing the latest state before resubmission.

**Exit** Test odd counts, powers of two, BYEs, multiple pools and arenas, duplicate requests, concurrent edits and rollback midway through a write. Compare expected participants and advancement, including both disciplines.

## Phase 5 — Recaps, print and exports

**Goal** Operators receive the same results and usable files.

- Move remaining recap reads to typed Elysia routes. Reuse scoring and medal calculations. Cover ties, incomplete matches and Seni publication rules.
- Keep binary and print handlers as direct responses. Verify authorization, filename, content type, ordering, totals, template layout and tournament isolation. Compare meaningful cells or rendered output when metadata varies.

**Exit** Complete a seeded tournament and reconcile winners, medals, printed reports and exports against known results. Check empty and incomplete tournaments.

## Phase 6 — Consolidate realtime

**Goal** Keep live scoring reliable through the HTTP migration.

- Check docs/REALTIME_V2.md against current code. Verify admin bootstrap, token issuance, role, match and judge boundaries, reconnect, outbox replay, duplicate commands, version gaps and server timer authority.
- Run both disciplines with several clients. Drop the connection after persistence but before acknowledgement and verify a retry changes the score only once. Check arena isolation and unpublished Seni scores.
- Inventory v1 clients and fixture dependencies. Port valuable assertions to v2 before removing unused v1 handlers. Keep the Socket.IO transport path required by /live. Retain a documented adapter if any supported client still needs it.

**Exit** Run bun test tests/realtime/v2-chaos.test.ts and the full realtime suite. Record multi-client results and evidence for each retirement decision.

## Phase 7 — Remove compatibility code and close out

**Goal** One understandable path per operation, with regression coverage for business behavior.

- Reconcile the inventory against runtime routes, browser callers, generated files, scripts and tests. Remove unused manifest dispatch, handler discovery, custom API matching, redirect helpers, legacy submissions and redundant DTOs. Retain needed security, static, print and download behavior.
- Test deep links, browser refresh, unknown API paths and retired mutation URLs. Old GET links must never perform writes. Verify a production build on an isolated clean database and an upgraded copy.
- Update README, architecture, operations, security and verification instructions. Mark superseded plans historical. Document any remaining compatibility endpoint, its consumer and retirement condition.

**Exit** Every inventory row has test evidence or an explicit unresolved risk. No production action depends on controller-name dispatch. Report remaining exceptions honestly.

## Verification and handoff after every phase

Run focused tests first, then from the repository root run these checks in the isolated environment.

```sh
bun run typecheck
bun test
bun run web:build
```

Run applicable fixture suites with BASE_URL pointing to the isolated server and DB_PATH to its disposable database using bun run verify. Inspect scripts/verify.sh for target selection. Report skipped suites individually. A zero exit with skipped targets does not prove parity. Do not require a running legacy app. For UI work record browser actions, network requests, observed results and reload persistence. Add repeatable tests for regressions.

For each phase log the goal, changed files, decisions and evidence, Context7 library IDs or fallback sources, commands and results, unverified cases, rollback steps and next unfinished task. If blocked, isolate the dependency and continue independent checks. Never weaken assertions to turn a failure green.
