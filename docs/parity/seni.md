# Seni parity checklist — Phase 0

Reference: original commit `5ab4049`; “current” means the working tree inspected in this audit, including local edits. This is a source comparison, not a browser pass. Neither version was run here; no real tournament data was used. **Unknown** means the action needs a browser test, even where code exists. **Different** means a source-level difference, not a verified runtime result. Owner for all rows: Phase 3 (draw/schedule), Phase 5 (live), or Phase 6 (reports), as shown. Check each box only with a recorded browser run and opened files.

Original source paths below are at `5ab4049`. Current paths are in the working tree. Related registration actions are covered separately. Tests must use a new disposable SQLite database and disposable output/upload folders, separate browser contexts, and no historical database or credentials.

## Repeatable synthetic tournament and independent score oracle

Create a new active tournament “Seni Uji”, with two pools and three categories: Tunggal Uji (`TUNGGAL`), Ganda Uji (`GANDA`), Regu Uji (`REGU`). Create three performing units A, B, C in each category, with distinct fictional contingents Alpha, Beta, Gamma. For each category draw, record the random order; it must contain each unit exactly once with numbers 1–3. Generate appearances once, assign all Tunggal to pool 1 and Ganda/Regu to pool 2, retaining draw numbers as performer numbers. Record the actual order before scoring; do not assume a random draw produces A, B, C. Open pool 1 and pool 2 simultaneously. Run every role and refresh in each discipline. Rank **within the same category**, descending published score; do not rank across categories or pools just because their raw numbers differ.

For Tunggal and Regu, each judge starts with 100 jurus points (14 and 12 jurus respectively). Enter no jurus deductions or penalties and enter the five kemantapan values below in judge order. For Ganda, enter the three values shown in every judge's card, with no penalties. Remove one highest and one lowest judge total, then **sum**, not average, the remaining three. These are hand calculations, made before running the current engine:

| Category/unit | Five judge inputs | Five judge totals | Expected published total and manual category rank |
| --- | --- | --- | --- |
| Tunggal A | kemantapan 50, 51, 52, 53, 54 | 150, 151, 152, 153, 154 | 151 + 152 + 153 = **456**, rank 1 |
| Tunggal B | 49, 50, 51, 52, 53 | 149, 150, 151, 152, 153 | 150 + 151 + 152 = **453**, rank 2 |
| Tunggal C | 48, 49, 50, 51, 52 | 148, 149, 150, 151, 152 | 149 + 150 + 151 = **450**, rank 3 |
| Regu A | kemantapan 50, 51, 52, 53, 54 | 150, 151, 152, 153, 154 | **456**, rank 1 |
| Regu B | 49, 50, 51, 52, 53 | 149, 150, 151, 152, 153 | **453**, rank 2 |
| Regu C | 48, 49, 50, 51, 52 | 148, 149, 150, 151, 152 | **450**, rank 3 |
| Ganda A | each judge: serang-bela 30, kekompakan 25, penghayatan 20 | 75, 75, 75, 75, 75 | 75 + 75 + 75 = **225**, rank 1 |
| Ganda B | each: 29, 25, 20 | 74, 74, 74, 74, 74 | **222**, rank 2 |
| Ganda C | each: 28, 25, 20 | 73, 73, 73, 73, 73 | **219**, rank 3 |

The original does not automatically rank Seni or award medals: these ranks are a human arithmetic oracle, not a claim that a ranking page exists. For an independent deduction probe, on a separate unscored Tunggal A card subtract 1 from jurus 1 for judge 3 and apply a 5-point penalty to judge 4: totals become 150, 151, 151, 148, 154; remove 148 and 154, yielding **452**. For Ganda A give judge 3 one `w-10`: totals become 75, 75, 65, 75, 75; result is **225**. Clear penalties and confirm the card returns to the starting value. Test tied extremes separately: equal totals must discard two distinct judges, not the same judge twice. Source: `app/Services/SeniService.js`, `app/DTO/pertandingan_{seni,ganda,regu}.json`.

## Draw and scheduling

| Done | Role, starting point → action | Expected observable outcome / failure probe | Original source; current source | Status / owner |
| --- | --- | --- | --- | --- |
| [ ] | Operator, units registered → select each Seni category | Names, contingents and existing draw numbers appear; empty category stays empty. | `resources/views/undian/seni.edge`, `UndianController.js`; `web/src/screens/undian/UndianSeni.tsx` | Unknown; 3 |
| [ ] | Operator → open Undi dialog, cancel | Dialog closes without changing numbers. | `public/js/digisilat-admin.js`, `undian/seni.edge`; `UndianDrawDialog.tsx` | Unknown; 3 |
| [ ] | Operator → confirm Undi, then redraw before locking | Each entrant has one number; redraw may change order. Verify after refresh; force request failure and check an error and unchanged saved numbers. Original random shuffle does not promise a new order. | `UndianService.js`, `UndianController.js`; `src/domain/undian.ts`, `UndianSeni.tsx` | Unknown; 3 |
| [ ] | Operator → lock drawn category; refresh | “Undian Dikunci”; Undi and lock no longer offered. In two tabs lock in A while B has dialog open, submit B: require explicit locked error and unchanged slots; compare category and tournament switching. This stale-tab error is proposed acceptance, not demonstrated original behavior. | `undian/seni.edge`, `UndianController.js`; `UndianSeni.tsx`, `src/modules/draws/service.ts` | Unknown; 3 |
| [ ] | Operator → generate schedule from drawn categories | One appearance per draw unit, performer number copied from draw, no pool assigned; repeat generation must not duplicate. Simulate interrupted generation and verify prior schedule survives intact. Original catches failure without a transaction, so a retry can duplicate partial rows. | `JadwalSeniController.generateJadwalSeni`; `src/domain/jadwal-seni.ts`, `JadwalSeni.tsx` | Unknown; 3 |
| [ ] | Operator → filter all/category, search and inspect appearance list | Only matching units, category, contingent, number, status and final score shown; reload preserves saved assignments. | `jadwal/seni.edge`, `PertandinganService.js`; `JadwalSeni.tsx` | Unknown; 3 |
| [ ] | Operator, no pools → select 1–4 and create | Correct pool cards appear; no automatic placement. Blank input must not silently invent a pool. | `jadwal/seni.edge`, `JadwalSeniController.updatePool`; `JadwalSeni.tsx` | Unknown; 3 |
| [ ] | Operator, unstarted appearance → Atur; edit performer number and choose pool; cancel then save | Cancel changes nothing; save moves the unit into selected pool and displays entered number. Verify failed save retains editable input and shows error; Atur is absent once started. | `public/js/digisilat-admin.js`, `jadwal/seni.edge`, `JadwalSeniController.updatePartaiSeni`; `JadwalSeni.tsx` | Unknown; 3 |
| [ ] | Operator → Reset Pool | Original clears pool count and assignments but retains performer numbers, results and statuses. Check on a disposable unstarted fixture. Completed-result behavior needs decision below. | `JadwalSeniController.resetPool`; `src/domain/jadwal-seni.ts`, `JadwalSeni.tsx` | Unknown; 3 |
| [ ] | Operator → Reset Nomor Penampil | Original clears performer numbers across tournament while retaining pools, results and statuses. Test unstarted fixture; see decision below. | `JadwalSeniController.resetNomorPenampil`; same current files | Unknown; 3 |
| [ ] | Operator → Mulai or Hentikan on schedule; launch pool | Starting shows BERJALAN and pool admin; stopping restores BELUM_DIMULAI. Start another in same pool, observe previous action and other pool. Original start resets every row with that pool number without tournament filter: do not reproduce cross-tournament mutation. | `SeniController.mulaiPertandingan`, `jadwal/seni.edge`; `SeniAdmin.tsx`, `src/domain/seni-live.ts` | Unknown; 3/5 |
| [ ] | Operator → Cetak Jadwal with all categories and filter | Original downloads `jadwal-seni.docx` containing assigned pools, category, unit, contingent and performer number. Open the file, compare actual ordering and category filter. | `JadwalSeniController.cetakSemuaJadwal`, `jadwal/seni.edge`; `JadwalSeni.tsx` | Unknown; 3/6 |
| [ ] | Operator → pool-specific print/download or preview route | Original routes provide `pool-N.docx` and HTML preview, but the schedule view inspected links only the all-pools download. Verify whether either is reachable from navigation; open actual output, check pool and order. | `start/routes.js`, `JadwalSeniController.cetakJadwal/lihatJadwal`, `seni/jadwal.edge`; `src/api/routes/jadwal.ts` | Unknown; 6 |

Original schedule print sorts by category ID and then performer number as strings, so “10” can precede “2”; verify and decide whether to preserve this visible ordering. Original draw redraw retains stale participant rows after deletion; do not accept duplicates as correct. Seni draw view has no visible Excel button; the shared export route alone is not evidence of a reachable Seni Excel action.

## Live roles, scoring and publication

For each row repeat Tunggal, Ganda and Regu in the fixture. Open Admin, Dewan, Display, Juri and Timer as separate windows. Where a current screen is present, runtime behavior is still **unknown** until tested. Source for all role rows: original `resources/views/seni/{admin.edge,tunggal,ganda,regu}/*`, `public/pertandingan/assets/js/modul/{tunggal,ganda,regu}-*.js`, `start/socket.js`, `app/Services/SeniService.js`; current `web/src/screens/live/seni/`, `src/realtime/handlers.ts`, `src/domain/seni-live.ts`. Owner: phase 5 except PDF (6).

| Done | Role and action | Expected outcome / failure probe | Current status |
| --- | --- | --- | --- |
| [ ] | Admin opens pool, returns to schedule, starts and stops an appearance | Pool list and active appearance update; live role links open in new windows only when active. Switching performance must not alter another pool. | Unknown |
| [ ] | Admin opens each Dewan, Display, Juri and Timer link | Each window opens the active performance and correct category; refresh and a second window retain the correct pool. No active performance should produce a useful error rather than another pool's data. | Unknown |
| [ ] | Juri selects judge number and connects | Show that judge's current card; judges 1–5 remain independent. Refresh or reconnect restores saved card; invalid judge number is rejected. | Unknown |
| [ ] | Tunggal/Regu juri selects jurus and applies a deduction | The selected jurus and total fall by 1; repeated deductions cannot take jurus below zero. A failed write must be visible, not silently counted. | Unknown |
| [ ] | Tunggal/Regu juri enters kemantapan/kekompakan with keypad; clear and submit | Clear changes pending entry only; submit replaces the selected judge's value and persists. Check boundary/invalid input using visible UI. | Unknown |
| [ ] | Tunggal/Regu juri adds each available penalty and clears penalties | Penalty appears on that card: `w-10` is −10, other supported penalties −5; clear removes that judge's penalties. Exercise duplicate clothing/time UI restrictions and failed writes. | Unknown |
| [ ] | Ganda juri selects serang-bela, kekompakan and penghayatan, types, clears and submits | Selected component changes for that judge and persists; clear pending keypad separately from clearing saved penalties. | Unknown |
| [ ] | Ganda juri adds each penalty and clears | Each non-`w-10` penalty costs 5 and `w-10` costs 10; clear resets that judge's counters. | Unknown |
| [ ] | Juri opens disqualification confirmation, cancels, then confirms | Cancel leaves card untouched; confirm records flag. Original sets only judge JSON flag and still includes the score; consequences need decision below. | Unknown |
| [ ] | Timer sets time, starts, pauses/stops, adds time, confirms or cancels reset | Display follows correct pool timer; cancel reset preserves time, confirm resets. Disconnect/reconnect and refresh must restore current time without affecting other pool. | Unknown |
| [ ] | Dewan reviews cards before publishing | Judge totals and deductions agree with entered values; public display must not reveal unpublished scores, including after refresh/reconnect. Verify network payload as well as visible UI. | Unknown; privacy requirement is phase 5 acceptance, not a claim about original |
| [ ] | Dewan publishes score | Display reveals five totals, discarded extremes and the independently calculated sum; schedule reflects final score. Refresh all windows, repeat publication and ensure no duplicate result. | Unknown |
| [ ] | Juri corrects a card after publication, Dewan republishes | Check when corrected values become public and that final result equals recalculation; original recomputes on publication, but policy needs decision below. | Unknown |
| [ ] | Dewan saves/prints score PDF | Inspect downloaded PDF, contestant, five cards, deductions and final total; exercise print-only view and failure. | Unknown; 6 |
| [ ] | Simulate disconnect after saved input but before acknowledgement, then retry | Exactly one deduction/penalty is counted and all windows converge after reconnect. Test same request in a second pool and concurrent judges. | Unknown; desired recovery acceptance |

> Resolved 2026-12-12: see [DECISIONS.md](DECISIONS.md), which overrides the open questions below.

## Decisions and broken original paths

- **Ties and ranking (phase 5/6):** If A and B both publish 456 in the same category, the original exposes scores but no Seni ranking or tiebreak rule. Decide shared place or a defined tiebreak before implementing medals; no winner can be inferred from the code.
- **Disqualification (phase 5):** If judge 3 marks A DIS while its calculated total is 456, original still calculates and stores the score and does not set the match's disqualification field. Decide whether A is excluded from ranking, who can decide, and what display should show.
- **Reset after completion (phase 3):** Original resets pool or performer numbers even for scored appearances, leaving scores and statuses intact. For example, resetting pool after A has 456 removes its pool assignment. Decide whether to block, require a specific correction flow, or retain this behavior before changing completed fixtures.
- **Correction after publication (phase 5):** If judge 3 changes A's 152 to 151 after publishing 456, decide whether the public should keep 456 until republished, immediately hide it, or show a corrected result. Preserve an explicit publication boundary.
- **Medal report (phase 6):** `JadwalTandingController.rekapSeni` renders missing `rekap.rekap-medali-seni`; the original does not supply a working Seni medal report. Document this as broken rather than claiming parity with a nonexistent report. Decide report rules before building one.
- **Original data/permissions and recovery:** role names describe screens, not proven access restrictions. Verify actual access checks and socket isolation in separate contexts; source inspection alone does not establish authorization or retry safety. Do not assume older behavior protects unpublished data.
