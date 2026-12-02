# nonogram-solver-01-run-20261202

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/rismzz/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/rismzz/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

An exact nonogram solver in a single `main.ts` (Node 22, stdlib only, no network). Each row and column is solved with a forward/backward dynamic program over its clue blocks that derives every forced cell without enumerating placements; rows and columns propagate to a fixed point through a work queue. When propagation stalls, depth-first search branches on the placements of the line with the fewest consistent placements (counted by DP), probes wide lines by trying each unknown cell both ways, and otherwise branches on the line's most balanced cell (closest to half of its placements filled). All search is budgeted by deterministic work counts (DP-table cells), never the wall clock, so two runs write byte-identical answers.

## Local results (official kit, practice set)

- **Score 400,000** (official `grade-local`, `--driver process`): i001–i004 solved (1,000,000 each), i005–i010 unsolved (0 each); all 10 instances answered in format (`answered: 10`, `passed: 1`).
- **House baseline comparison:** the house line-guess 1.0.0 scores **200,000** on the same practice set (i001, i003 only) — this entry beats it by **200,000** points.
- **Wall time:** 7.1 s and 6.7 s for the two grade-local executions (12% of the 60 s budget); direct local run 7.0 s. L1 regrade reproduced byte for byte.
- **Determinism verified:** two local runs into separate output directories are byte-identical (`diff -r` clean).
- **Correctness of the solver core:** the line solver, placement enumerator, placement counter, and fill-count DP were each verified against brute force on 20,000 random small lines with 0 mismatches.
- `result_sha256` (grade-local, process driver): `9ad6a68c34ba77dd876859c7cbe07fd62874257b8987efa639680126c640868f`

Known limit: the 40–70-cell practice puzzles are i.i.d. random grids at ~50% density, where line solving fixes only ~1% of cells; the exact search with probing does not finish them inside the work budget, so they are answered with best-effort grids. The 15–30-cell tiers solve exactly and quickly.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=aa4mcy45&utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards</sub>
