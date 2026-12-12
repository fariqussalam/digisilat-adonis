# Competition rule decisions

Decided by Fariq on 2026-12-12. These settle the open items in the
[Tanding](tanding.md) and [Seni](seni.md) checklists and override "keep the
original behavior" where they differ. Each one needs a browser or rule test
before its phase is accepted.

## Tanding

| # | Situation | Decision | Phase |
|---|---|---|---|
| T1 | 5 entrants: the original draw gives `[1,BYE],[2,3],[BYE,BYE],[4,5]` with an empty-vs-empty phantom match. | **Hide the phantom match.** The bracket shows the same slots as the original, but the empty-vs-empty match never appears in the schedule, partai numbering or printouts. | 3 |
| T2 | Reset Gelanggang after a match already has a winner. | **Reset assignments only.** Clear arena and partai assignments; keep every winner, score and status unchanged. Do not reset statuses to Belum Dimulai. | 3 |
| T3 | A judge presses a score while the timer is paused or has run out. | **Accept anytime, as before.** No timing check. The dewan can delete a wrong entry. | 4 |
| T4 | When a result becomes final. Example: Citra replaces Ari as semifinal winner. | **Announcing marks the match finished.** The winner can be corrected until the next-round match starts. After that, the correction is refused with a clear message. Advancement happens exactly once. | 4 |
| T5 | Medals for small classes. | **Semifinal losers get bronze.** 3 entrants: the loser of the only semifinal gets bronze (one bronze). 4 entrants: both semifinal losers get bronze. 2 entrants: gold and silver only, with no crash. | 6 |
| T6 | Tab B submits Undi after tab A locked the draw. Excel export for an unsupported size. | **Approved as proposed.** B shows **Undian Dikunci**, keeps every slot and refreshes its buttons. An unsupported export shows a visible error instead of an empty download. | 3 |

## Seni

| # | Situation | Decision | Phase |
|---|---|---|---|
| S1 | A and B both score 456 in one category. | **Tiebreak: fewer penalties first** (lower total dewan deductions ranks higher). If still equal: open. Until a second rule is decided, show a shared place and skip the next place. | 5/6 |
| S2 | Judge 3 marks A as DIS while A's total is 456. | **Any judge's DIS excludes A.** A is removed from ranking and medals and the display shows Diskualifikasi. The score is still stored for the record. | 5 |
| S3 | Reset pool or performer numbers after A has scored. | **Keep the original behavior.** Reset clears pool and performer number for every performance; scores and statuses stay. Ranking and medals are per category, so they must not depend on pool. | 3 |
| S4 | Judge 3 changes 152 to 151 after 456 was published. | **Show the corrected score live.** After a performance is published, its display follows corrections immediately (455). Before the first publication, the public display still shows nothing. | 5 |
| S5 | Seni medal report. The original page never existed. | **Build it from the ranking.** Gold, silver and bronze per Seni category from S1/S2, included in the kontingen medal recap. This is a deliberate addition, not parity. | 6 |

## Verified rather than decided

- **Screen access and socket isolation.** The original's role names describe screens, not proven restrictions. Test what the current app actually enforces (separate browser contexts, other arena or pool, unpublished data on reconnect) and report the result. Do not add new access rules without asking.

## Still open

- **S1 second tiebreak.** What decides when penalties are also equal (time, kebenaran, kemantapan, or a shared place)?
- **S2 and S4 together.** If a performance is published and a judge then marks DIS, S4 means the display updates at once to Diskualifikasi. Confirm this during Phase 5.
