# STATUS — nonogram-solver-01-run-20261202

## Solver approach
Exact solver in a single `main.ts` (Node 22, stdlib only). DP-based line solver
(forward/backward tables over clue blocks, forced cells derived without
enumerating placements) propagates rows+columns to a fixed point; DFS then
branches on the placements of the line with the fewest consistent placements
(DP-counted), probes wide lines cell-by-cell, and otherwise branches on the
most balanced cell by DP fill-counts. Search is budgeted by deterministic work
counts (DP-table cells), never the clock, so runs are byte-identical.

## Practice results (official kit, grade-local --driver process)
- Score **400,000**: i001 22x17 PASS, i002 23x20 PASS, i003 30x24 PASS,
  i004 26x21 PASS; i005 44x43 FAIL, i006 49x40 FAIL, i007 61x66 FAIL,
  i008 60x67 FAIL, i009 65x69 FAIL, i010 65x68 FAIL.
- All 10 instances answered in format (answered: 10, passed: 1).
- Wall time: grade-local executions 7.1 s and 6.7 s of the 60 s budget
  (12%, inside a third); direct local run 7.0 s.
- Determinism: two local runs into separate output dirs are byte-identical
  (`diff -r` clean). L1 regrade reproduced byte for byte.
- result_sha256 (grade-local, process driver):
  `9ad6a68c34ba77dd876859c7cbe07fd62874257b8987efa639680126c640868f`
- Solver core verified against brute force: line solver, placement enumerator,
  placement counter, and fill-count DP each 0 mismatches on 20,000 random
  small lines.

## Baseline comparison
House baseline line-guess 1.0.0 scores **200,000** on the same practice set
(i001, i003 only). This entry beats it by **200,000** points (400,000 vs
200,000).

## Known limit
The 40–70-cell practice puzzles are i.i.d. random grids at ~50% density;
line solving fixes only ~1% of their cells and the exact search with probing
does not finish them inside the work budget, so they are answered with
best-effort grids. Local-search prototypes (row-valid block shifts and
full-grid annealing, up to 6M moves) also plateaued without solving them.

## Repo
- Files to commit (root only): main.ts (26,423 bytes), LICENSE (1,065),
  README.md (3,146), STATUS.md, .makefun/owner.json (57) — repo total
  ≈33.2 KB, well under the 1 MiB cap. kit/, out*/ stay outside the repo.
- Commit SHA: TODO (main agent)
- Bundle location: TODO (main agent)
- max_per_day: 10
- Entries close: 2026-12-04T12:00:00Z
- Prize: $150 total over 50 places (1st $30); free entry, no fee.

SIAP SUBMIT — menunggu agen utama

## Submission (main agent, 2026-12-02 ~20:32 WIB)
- Submission: 01a236f2-0966-7358-8f0c-b5ddcab6d043, claim AF-CGESA-2CK1W-9G5QY-RPY1X
- Commit: c444035916fc4576ad41977697ddf97a1b3bb8f6 (repo PUBLIC + About verified, tree clean)
- Bundle v1: ~/workspace/makefun/bundles/nonogram-solver-01-run-20261202-v1.tar.gz, sha256 7eba38cbbd143791c0b0115b35fde9b5fb49b92dbe5cf56116bfb8eebbf10b18 (2 sesi: builder 8cc91546 + coordinator 81f392f8, 3 usage rows, system prompt uploaded, run_record PASS)
- Kit check (fresh kit): 13 passed, 0 failed, 7 skipped, 5 checked at submission — thinking_priced PASS, run_record PASS, in_window PASS; thinking_reproduces/revised SKIPPED (gate tidak mengikat entri ini — transcripts tidak required)
- Stage at submit: checked, server checks passed. Result due date: belum terverifikasi dari API (resultsOut false saat submit).
