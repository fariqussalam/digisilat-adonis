# BYE templates — codified

Status: reference for the draw engine v2 (`docs/EVOLUTION_PLAN.md` §6).
Source of truth for the numbers: `settings.TEMPLATE_BAGAN` in
`fixtures/legacy/db/digisilat.seed.sqlite` (and `data/digisilat.sqlite` after
import), parsed by `src/domain/bracket.ts` (`getTemplateBagan`,
`lookupTemplateBracket`).

## TL;DR — what is the max?

| Thing | Maximum | Notes |
|---|---:|---|
| Hand-authored bye templates | **19 peserta** | `TEMPLATE_BAGAN` has keys `2`…`19` (18 brackets) |
| Generated (standard) brackets | engine: any n ≥ 20; **product: 50** | `buildFallbackMatchups()` for n ≥ 20, `slots = nextPow2(n)` |
| XLSX bracket export | **50 peserta** | `BRACKET_MAX_PESERTA = 50` in `src/exports/xlsx.ts`; template has `B_2..B_50` + `D_2..D_50` (98 sheets) |
| Classes above 50 | unsupported | legacy logged "No Sheet Found" and returned an empty 200; v2 must reject with 400/422 |

**The enforced maximum is 50 participants per class.** The 2–19 range is the
only range with hand-authored bye placement; 20–50 are generated with the
standard seeded order. If a 51+ class is ever required, the XLSX template and
the draw UI both need extending first.

## 1. Template format

`settings.TEMPLATE_BAGAN` is JSON:

```json
{ "brackets": {
    "5": { "jumlah": 5,
           "data": { "teams": [["Undian:1", null], ["Undian:2", "Undian:3"],
                               [null, null], ["Undian:4", "Undian:5"]],
                     "results": [] } },
    "…": {}
} }
```

- `brackets` is keyed by the **participant count** `n`, not by bracket slots.
- `data.teams` is the list of **round-1 matches**; each match is two cells.
- A cell is `"Undian:k"` (the athlete with `nomor_undian = k`) or `null` (bye).
- `data.results` is always empty; later rounds are materialised as `ELIMINASI`
  rows whose sides are feeder match ids, not seeded here.
- A `[null, null]` match is a **phantom** — it materialises as an immediately
  finished match (`SELESAI`, `pemenang = BIRU`, `alasan = "Menang BYE"`). The
  seeded database contains one (match id 17), so this is observable behaviour,
  not a theoretical edge case.

## 2. The codified table (v1 templates, verbatim)

Slot positions are 1-based over the flattened round-1 bracket (`slots = 2 ×
matches`). `[a,b]` is one round-1 match; `·` is a bye.

| n | slots | byes | phantom | bye slot positions | round-1 pairs |
|---:|---:|---:|---:|---|---|
| 2 | 2 | 0 | 0 | — | `[1,2]` |
| 3 | 4 | 1 | 0 | 2 | `[1,·] [2,3]` |
| 4 | 4 | 0 | 0 | — | `[1,2] [3,4]` |
| 5 | 8 | 3 | 1 | 2, 5, 6 | `[1,·] [2,3] [·,·] [4,5]` |
| 6 | 8 | 2 | 0 | 2, 8 | `[1,·] [2,3] [4,5] [6,·]` |
| 7 | 8 | 1 | 0 | 8 | `[1,2] [3,4] [5,6] [7,·]` |
| 8 | 8 | 0 | 0 | — | `[1,2] [3,4] [5,6] [7,8]` |
| 9 | 16 | 7 | 3 | 2, 5, 6, 11, 12, 15, 16 | `[1,·] [2,3] [·,·] [4,5] [6,7] [·,·] [8,9] [·,·]` |
| 10 | 16 | 6 | 2 | 2, 7, 8, 11, 12, 16 | `[1,·] [2,3] [4,5] [·,·] [6,7] [·,·] [8,9] [10,·]` |
| 11 | 16 | 5 | 0 | 2, 8, 10, 12, 16 | `[1,·] [2,3] [4,5] [6,·] [7,·] [8,·] [9,10] [11,·]` |
| 12 | 16 | 4 | 0 | 2, 8, 10, 16 | `[1,·] [2,3] [4,5] [6,·] [7,·] [8,9] [10,11] [12,·]` |
| 13 | 16 | 3 | 0 | 2, 10, 16 | `[1,·] [2,3] [4,5] [6,7] [8,·] [9,10] [11,12] [13,·]` |
| 14 | 16 | 2 | 0 | 2, 16 | `[1,·] [2,3] [4,5] [6,7] [8,9] [10,11] [12,13] [14,·]` |
| 15 | 16 | 1 | 0 | 10 | `[1,2] [3,4] [5,6] [7,8] [9,·] [10,11] [12,13] [14,15]` |
| 16 | 16 | 0 | 0 | — | `[1,2] [3,4] [5,6] [7,8] [9,10] [11,12] [13,14] [15,16]` |
| 17 | 32 | 15 | 0 | 2, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32 | `[1,·] [2,3] [4,·] [5,·] [6,·] [7,·] [8,·] [9,·] [10,·] [11,·] [12,·] [13,·] [14,·] [15,·] [16,·] [17,·]` |
| 18 | 32 | 14 | 0 | 2, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 32 | `[1,·] [2,3] [4,·] [5,·] [6,·] [7,·] [8,·] [9,·] [10,·] [11,·] [12,·] [13,·] [14,·] [15,·] [16,17] [18,·]` |
| 19 | 32 | 13 | 0 | 2, 6, 8, 10, 12, 16, 18, 20, 22, 24, 26, 28, 32 | `[1,·] [2,3] [4,·] [5,·] [6,·] [7,·] [8,9] [10,·] [11,·] [12,·] [13,·] [14,·] [15,·] [16,·] [17,18] [19,·]` |

Invariants that hold today (and must keep holding for v1):

- `slots = nextPow2(n)` for every n.
- `byes = slots − n` for every n (count of `null` cells).
- Every `Undian:k` for k = 1..n appears exactly once; no extra numbers.
- `jumlah == n` for every key.
- Bye placement is **data, not a formula**: it is irregular by design (e.g. n=15
  has its bye at slot 10, n=17 uses 32 slots with 15 byes, n=17 places the only
  real match at slots 3–4).

## 3. Quirks worth naming (so nobody "fixes" them by accident)

1. **Phantom matches.** n=5, 9 and 10 glue byes together into `[null, null]`
   matches instead of advancing an athlete. That row becomes a finished "BYE
   match" and appears in the bracket data. This is visible in the seeded DB.
2. **Irregular bye placement.** The hand-authored layouts are not standard
   seeded brackets. n=6 puts byes at slots 2 and 8; the canonical layout puts
   them at 2 and 6. n=15 puts the only bye at slot 10 instead of 16.
3. **Count-keyed, not slot-keyed.** n=17, 18 and 19 all use a 32-slot bracket,
   so the template grows two rounds before the participant count forces it.
4. **Fallback discontinuity at 20.** n=19 is hand-authored and irregular; n=20
   switches to the standard seeded formula. The visual bracket and the bye
   distribution change character exactly at 20.
5. **Export ceiling 50, draw ceiling 19.** The live draw uses a template only up
   to 19 and the generated bracket from 20; the XLSX export template supports
   2–50. A 51+ class still "draws" but cannot export.
6. **`results` is dead.** No template ships round-2+ results; feeders are built
   from `ELIMINASI` rows. Do not start reading `data.results` in v2.

## 4. v2 canonical rule (proposal for new brackets)

For new tournaments (`bracket_version = 2`), use one formula for all n = 2..50:

```
slots   = nextPow2(n)
order   = standardSeedOrder(slots)        // e.g. 8 -> [1,8,4,5,2,7,3,6]
seeds   = 1..slots                         // seed k placed at order position k
cell(p) = "Undian:" + order[p] if order[p] <= n else null
matches = adjacent pairs of the seed order
```

Consequences:

- `byes = slots − n`, exactly as today.
- Byes always fall **against the top seeds** (seeds > n are the byes).
- A match never has two byes (`n > slots/2` for every n ≥ 2), so **no phantom
  matches** in v2.
- Deterministic and reproducible: the bracket is a pure function of n; the draw
  seed only decides *which athlete* gets draw number k.

Example, n = 6 (`slots = 8`, order `[1,8,4,5,2,7,3,6]`):

```
round 1: [1,·] [4,5] [2,·] [3,6]      bye slots: 2, 6
v1 was:  [1,·] [2,3] [4,5] [6,·]      bye slots: 2, 8
```

Recommendation: **v2 uses the canonical rule; v1 templates stay as data** for
tournaments created before the switch (existing brackets must not move). If a
federation insists on the legacy layouts for new brackets, import the 18 rule
sets from `TEMPLATE_BAGAN` into v2 as an explicit `layout: "legacy-<n>"` option —
never re-derive them.

## 5. Tests to add (Phase 5, workstream C)

Golden tests against the v1 data (protects existing tournaments):

- for n = 2..19, the parsed template satisfies `byes = nextPow2(n) − n`;
- every `Undian:k`, k = 1..n, exactly once;
- the bye-slot positions equal the table in §2 (freeze the table in a fixture);
- `[null, null]` phantoms only for n ∈ {5, 9, 10} and materialise as
  `SELESAI / Menang BYE` matches.

Property tests for v2 (n = 2..50):

- `byes = nextPow2(n) − n`, and every match has ≤ 1 bye;
- bye slots are exactly the positions of seeds > n in `standardSeedOrder`;
- every participant appears exactly once in round 1;
- re-running generation is rejected by the state machine, not duplicated;
- n outside 2..50 is rejected with a typed error (no empty 200).

## 6. Decision still open

- **Seeding source:** the canonical rule above only fixes *bye placement*
  relative to draw numbers. Whether draw number 1 should be the defending
  champion, a federation ranking, or pure random is still open
  (`docs/EVOLUTION_PLAN.md` §12.2).
