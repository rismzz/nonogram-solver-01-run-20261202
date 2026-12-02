// Nonogram solver: exact DP line solving + placement-branching DFS.
//
// Approach (written from scratch for this bounty):
//  - Each row/column is solved with a forward/backward dynamic program over
//    its clue blocks. The DP never enumerates placements: it derives, for
//    every cell, whether it can be filled and whether it can be empty in
//    some placement consistent with the cells already known, and fixes the
//    cells that are the same in all of them.
//  - Rows and columns propagate to a fixed point through a work queue.
//  - When propagation stalls, depth-first search branches on the
//    placements of the unresolved line with the fewest consistent
//    placements (bounded enumeration, deterministic order), propagating
//    after every branch. A deterministic global work budget (counted in
//    line solves, never wall-clock time) keeps a pathological puzzle from
//    eating the shared 60 s wall; a puzzle that exhausts its share is
//    answered with its best-effort grid so the run still finishes.
//  - No clock, no environment and no randomness influence the output, so
//    two runs on the same set write byte-identical answers.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const parts = lines[0]!.trim().split(/\s+/).map(Number);
  const width = parts[0]!;
  const height = parts[1]!;
  const clue = (line: string | undefined): number[] => {
    const t = (line ?? '').trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows: number[][] = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  const cols: number[][] = [];
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

/**
 * Scratch buffers for one puzzle's line solves. `pre`/`suf` hold the
 * forward/backward placement tables for a line of length up to maxN with
 * up to maxK blocks; `diff` is the coverage counter for "can be filled".
 */
interface Scratch {
  pre: Uint8Array;
  suf: Uint8Array;
  cnt: Int32Array;
  pc: Float64Array;
  sc: Float64Array;
  fillDiff: Float64Array;
  fill: Float64Array;
  diff: Int32Array;
  canEmpty: Uint8Array;
  emptyPref: Int32Array;
  line: Int8Array;
}

function makeScratch(maxN: number, maxK: number): Scratch {
  const stride = maxN + 1;
  return {
    pre: new Uint8Array((maxK + 1) * stride),
    suf: new Uint8Array((maxK + 1) * stride),
    cnt: new Int32Array((maxK + 1) * stride),
    pc: new Float64Array((maxK + 1) * stride),
    sc: new Float64Array((maxK + 1) * stride),
    fillDiff: new Float64Array(maxN + 1),
    fill: new Float64Array(maxN),
    diff: new Int32Array(maxN + 1),
    canEmpty: new Uint8Array(maxN),
    emptyPref: new Int32Array(maxN + 1),
    line: new Int8Array(maxN),
  };
}

/**
 * Solve one line in place. `cells` holds -1/0/1 for the line's n cells.
 * Returns -1 on contradiction, otherwise the number of cells newly fixed.
 */
function solveLine(clue: number[], cells: Int8Array, n: number, s: Scratch): number {
  const k = clue.length;
  const stride = n + 1;
  const { pre, suf } = s;

  // Prefix counts of EMPTY cells, for O(1) "block fits here" checks.
  const ep = s.emptyPref;
  ep[0] = 0;
  for (let j = 0; j < n; j++) ep[j + 1] = ep[j] + (cells[j] === EMPTY ? 1 : 0);
  const blockFits = (a: number, b: number): boolean => ep[b + 1] - ep[a] === 0;

  // pre[i][j]: first i blocks fit inside the first j cells.
  pre[0] = 1;
  for (let j = 1; j <= n; j++) pre[j] = cells[j - 1] !== FILLED && pre[j - 1] ? 1 : 0;
  for (let i = 1; i <= k; i++) {
    const b = clue[i - 1]!;
    const row = i * stride;
    const prev = (i - 1) * stride;
    pre[row] = 0;
    for (let j = 1; j <= n; j++) {
      let ok = 0;
      if (cells[j - 1] !== FILLED && pre[row + j - 1]) {
        ok = 1;
      } else if (j >= b) {
        const start = j - b;
        if (
          blockFits(start, j - 1) &&
          (start === 0 || cells[start - 1] !== FILLED) &&
          pre[prev + (start > 0 ? start - 1 : 0)]
        ) {
          ok = 1;
        }
      }
      pre[row + j] = ok;
    }
  }
  if (!pre[k * stride + n]) return -1;

  // suf[i][j]: last i blocks fit inside cells j..n-1.
  suf[n] = 1;
  for (let j = n - 1; j >= 0; j--) suf[j] = cells[j] !== FILLED && suf[j + 1] ? 1 : 0;
  for (let i = 1; i <= k; i++) {
    const b = clue[k - i]!;
    const row = i * stride;
    const prev = (i - 1) * stride;
    suf[row + n] = 0;
    for (let j = n - 1; j >= 0; j--) {
      let ok = 0;
      if (cells[j] !== FILLED && suf[row + j + 1]) {
        ok = 1;
      } else {
        const end = j + b - 1;
        if (end < n && blockFits(j, end) && (end + 1 >= n || cells[end + 1] !== FILLED)) {
          if (suf[prev + Math.min(end + 2, n)]) ok = 1;
        }
      }
      suf[row + j] = ok;
    }
  }

  // canEmpty[c]: some i blocks before c, the rest after c.
  const canEmpty = s.canEmpty;
  for (let c = 0; c < n; c++) {
    let ok = 0;
    for (let i = 0; i <= k; i++) {
      if (pre[i * stride + c] && suf[(k - i) * stride + c + 1]) {
        ok = 1;
        break;
      }
    }
    canEmpty[c] = ok;
  }

  // Coverage: for every block, every start that can occur, mark the cells
  // it covers. A cell is possibly filled iff some block covers it.
  const diff = s.diff;
  for (let j = 0; j <= n; j++) diff[j] = 0;
  for (let i = 0; i < k; i++) {
    const b = clue[i]!;
    for (let start = 0; start + b <= n; start++) {
      const end = start + b - 1;
      const beforeOk = pre[i * stride + (start > 0 ? start - 1 : 0)] && (start === 0 || cells[start - 1] !== FILLED);
      if (!beforeOk) continue;
      if (!blockFits(start, end)) continue;
      const afterOk = suf[(k - i - 1) * stride + Math.min(end + 2, n)] && (end + 1 >= n || cells[end + 1] !== FILLED);
      if (!afterOk) continue;
      diff[start]++;
      diff[end + 1]--;
    }
  }

  let changed = 0;
  let cover = 0;
  for (let c = 0; c < n; c++) {
    cover += diff[c];
    const mayFill = cover > 0;
    const mayEmpty = canEmpty[c] === 1;
    if (!mayFill && !mayEmpty) return -1;
    if (cells[c] === UNKNOWN) {
      if (mayFill && !mayEmpty) {
        cells[c] = FILLED;
        changed++;
      } else if (mayEmpty && !mayFill) {
        cells[c] = EMPTY;
        changed++;
      }
    }
  }
  return changed;
}

/**
 * Count the placements of one line consistent with its known cells,
 * capped at cap + 1 (so a huge count costs no more than a small one).
 * Same transitions as the prefix DP, but adding counts instead of booleans.
 */
function countPlacements(clue: number[], cells: Int8Array, n: number, cap: number, s: Scratch): number {
  const k = clue.length;
  const stride = n + 1;
  const cnt = s.cnt;
  const ep = s.emptyPref;
  ep[0] = 0;
  for (let j = 0; j < n; j++) ep[j + 1] = ep[j] + (cells[j] === EMPTY ? 1 : 0);
  const blockFits = (a: number, b: number): boolean => ep[b + 1] - ep[a] === 0;
  const add = (a: number, b: number): number => {
    const v = a + b;
    return v > cap ? cap + 1 : v;
  };
  cnt[0] = 1;
  for (let j = 1; j <= n; j++) cnt[j] = cells[j - 1] !== FILLED && cnt[j - 1] ? 1 : 0;
  for (let i = 1; i <= k; i++) {
    const b = clue[i - 1]!;
    const row = i * stride;
    const prev = (i - 1) * stride;
    cnt[row] = 0;
    for (let j = 1; j <= n; j++) {
      let v = 0;
      if (cells[j - 1] !== FILLED) v = add(v, cnt[row + j - 1]);
      if (j >= b) {
        const start = j - b;
        if (
          blockFits(start, j - 1) &&
          (start === 0 || cells[start - 1] !== FILLED) &&
          cnt[prev + (start > 0 ? start - 1 : 0)]
        ) {
          v = add(v, cnt[prev + (start > 0 ? start - 1 : 0)]);
        }
      }
      cnt[row + j] = v;
    }
  }
  return cnt[k * stride + n];
}
/**
 * Exact (uncapped, floating point) placement counts, prefix and suffix,
 * plus per-cell fill counts: fill[c] is the number of consistent
 * placements in which cell c is filled, total is the placement count.
 * Used to pick the most balanced cell to branch on.
 */
function lineFillCounts(clue: number[], cells: Int8Array, n: number, s: Scratch): { total: number; fill: Float64Array } {
  const k = clue.length;
  const stride = n + 1;
  const { pc, sc } = s;
  const ep = s.emptyPref;
  ep[0] = 0;
  for (let j = 0; j < n; j++) ep[j + 1] = ep[j] + (cells[j] === EMPTY ? 1 : 0);
  const blockFits = (a: number, b: number): boolean => ep[b + 1] - ep[a] === 0;

  pc[0] = 1;
  for (let j = 1; j <= n; j++) pc[j] = cells[j - 1] !== FILLED && pc[j - 1] ? 1 : 0;
  for (let i = 1; i <= k; i++) {
    const b = clue[i - 1]!;
    const row = i * stride;
    const prev = (i - 1) * stride;
    pc[row] = 0;
    for (let j = 1; j <= n; j++) {
      let v = 0;
      if (cells[j - 1] !== FILLED) v += pc[row + j - 1];
      if (j >= b) {
        const start = j - b;
        if (blockFits(start, j - 1) && (start === 0 || cells[start - 1] !== FILLED)) {
          v += pc[prev + (start > 0 ? start - 1 : 0)];
        }
      }
      pc[row + j] = v;
    }
  }
  sc[n] = 1;
  for (let j = n - 1; j >= 0; j--) sc[j] = cells[j] !== FILLED && sc[j + 1] ? 1 : 0;
  for (let i = 1; i <= k; i++) {
    const b = clue[k - i]!;
    const row = i * stride;
    const prev = (i - 1) * stride;
    sc[row + n] = 0;
    for (let j = n - 1; j >= 0; j--) {
      let v = 0;
      if (cells[j] !== FILLED) v += sc[row + j + 1];
      const end = j + b - 1;
      if (end < n && blockFits(j, end) && (end + 1 >= n || cells[end + 1] !== FILLED)) {
        v += sc[prev + Math.min(end + 2, n)];
      }
      sc[row + j] = v;
    }
  }
  const total = pc[k * stride + n];
  const diff = s.fillDiff;
  for (let j = 0; j <= n; j++) diff[j] = 0;
  for (let i = 0; i < k; i++) {
    const b = clue[i]!;
    for (let start = 0; start + b <= n; start++) {
      const end = start + b - 1;
      const beforeOk = pc[i * stride + (start > 0 ? start - 1 : 0)] && (start === 0 || cells[start - 1] !== FILLED);
      if (!beforeOk) continue;
      if (!blockFits(start, end)) continue;
      const afterOk = sc[(k - i - 1) * stride + Math.min(end + 2, n)] && (end + 1 >= n || cells[end + 1] !== FILLED);
      if (!afterOk) continue;
      const w = pc[i * stride + (start > 0 ? start - 1 : 0)] * sc[(k - i - 1) * stride + Math.min(end + 2, n)];
      diff[start] += w;
      diff[end + 1] -= w;
    }
  }
  const fill = s.fill;
  let run = 0;
  for (let c = 0; c < n; c++) {
    run += diff[c];
    fill[c] = run;
  }
  return { total, fill };
}

function enumeratePlacements(
  clue: number[],
  cells: Int8Array,
  n: number,
  cap: number,
  out: Int8Array[],
  work: { count: number },
): void {
  const k = clue.length;
  const cur = new Int8Array(n).fill(EMPTY);
  // Prefix counts of FILLED cells, to reject placements covering a known EMPTY fast.
  const fp = new Int32Array(n + 1);
  for (let j = 0; j < n; j++) fp[j + 1] = fp[j] + (cells[j] === FILLED ? 1 : 0);
  const rec = (block: number, pos: number): void => {
    if (out.length >= cap) return;
    work.count++;
    if (block === k) {
      // Every cell from the separator after the last block on must hold
      // no FILLED cell.
      if (fp[n] - fp[pos > 0 ? pos - 1 : 0] === 0) out.push(cur.slice());
      return;
    }
    const b = clue[block]!;
    // Minimum room the remaining blocks need after this one.
    let rest = 0;
    for (let i = block + 1; i < k; i++) rest += clue[i]! + 1;
    for (let start = pos; start + b + rest <= n; start++) {
      if (out.length >= cap) return;
      // No FILLED cell may sit in the gap before this block, including
      // the separator cell after the previous block.
      if (fp[start] - fp[pos > 0 ? pos - 1 : 0] > 0) break;
      // The block may not cover a known EMPTY cell, and the cell just
      // before it (when it is a separator) may not be FILLED.
      let bad = false;
      for (let j = start; j < start + b; j++) {
        if (cells[j] === EMPTY) {
          bad = true;
          break;
        }
      }
      if (bad) {
        // A known EMPTY inside the block rules this start out, but a later
        // start may still work; keep scanning.
        continue;
      }
      if (start > pos && cells[start - 1] === FILLED) continue;
      for (let j = start; j < start + b; j++) cur[j] = FILLED;
      rec(block + 1, start + b + 1);
      for (let j = start; j < start + b; j++) cur[j] = EMPTY;
    }
  };
  rec(0, 0);
}

class Solver {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
  grid: Int8Array;
  scratch: Scratch;
  work: { count: number };
  budget: number;
  exhausted: boolean;

  constructor(puzzle: Puzzle, budget: number) {
    this.width = puzzle.width;
    this.height = puzzle.height;
    this.rows = puzzle.rows;
    this.cols = puzzle.cols;
    this.grid = new Int8Array(puzzle.width * puzzle.height).fill(UNKNOWN);
    let maxN = 0;
    let maxK = 0;
    for (const c of puzzle.rows) maxK = Math.max(maxK, c.length);
    for (const c of puzzle.cols) maxK = Math.max(maxK, c.length);
    maxN = Math.max(puzzle.width, puzzle.height);
    this.scratch = makeScratch(maxN, maxK);
    this.work = { count: 0 };
    this.budget = budget;
    this.exhausted = false;
  }

  /** Propagate rows+columns to a fixed point. False = contradiction. */
  propagate(): boolean {
    const { width: W, height: H } = this;
    const total = W + H;
    const queue: number[] = [];
    const inQueue = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      queue.push(i);
      inQueue[i] = 1;
    }
    let head = 0;
    while (head < queue.length) {
      if (this.work.count > this.budget) {
        this.exhausted = true;
        return true; // stop early; grid keeps its best effort so far
      }
      const id = queue[head++]!;
      inQueue[id] = 0;
      if (id < H) {
        // Row id.
        const y = id;
        const line = this.scratch.line;
        const off = y * W;
        for (let x = 0; x < W; x++) line[x] = this.grid[off + x]!;
        const clue = this.rows[y]!;
        this.work.count += 4 * (clue.length + 1) * (W + 1);
        const r = solveLine(clue, line, W, this.scratch);
        if (r < 0) return false;
        if (r > 0) {
          for (let x = 0; x < W; x++) {
            if (this.grid[off + x] !== line[x]) {
              this.grid[off + x] = line[x]!;
              const cid = H + x;
              if (!inQueue[cid]) {
                queue.push(cid);
                inQueue[cid] = 1;
              }
            }
          }
        }
      } else {
        // Column id - H.
        const x = id - H;
        const line = this.scratch.line;
        for (let y = 0; y < H; y++) line[y] = this.grid[y * W + x]!;
        const clue = this.cols[x]!;
        this.work.count += 4 * (clue.length + 1) * (H + 1);
        const r = solveLine(clue, line, H, this.scratch);
        if (r < 0) return false;
        if (r > 0) {
          for (let y = 0; y < H; y++) {
            if (this.grid[y * W + x] !== line[y]) {
              this.grid[y * W + x] = line[y]!;
              if (!inQueue[y]) {
                queue.push(y);
                inQueue[y] = 1;
              }
            }
          }
        }
      }
    }
    return true;
  }

  isSolved(): boolean {
    for (let i = 0; i < this.grid.length; i++) if (this.grid[i] === UNKNOWN) return false;
    return true;
  }

  /**
   * Pick the unresolved line with the fewest consistent placements
   * (counted by DP, not enumerated). Returns placements to branch on when
   * that count is small, otherwise a single cell of that line to branch
   * on, or null when no line can branch (contradiction, or a fully
   * resolved grid that propagation already certified).
   */
  pickBranch():
    | { kind: 'placements'; isRow: boolean; index: number; placements: Int8Array[] }
    | { kind: 'wide'; isRow: boolean; index: number }
    | null {
    const { width: W, height: H } = this;
    const cap = 2048;
    let best: { isRow: boolean; index: number; count: number } | null = null;
    const line = this.scratch.line;
    const consider = (isRow: boolean, index: number, clue: number[], n: number): 'ok' | 'done' | 'bad' => {
      let unknown = 0;
      for (let j = 0; j < n; j++) if (line[j] === UNKNOWN) unknown++;
      if (unknown === 0) return 'ok';
      this.work.count += (clue.length + 1) * (n + 1);
      const count = countPlacements(clue, line, n, cap, this.scratch);
      if (count === 0) return 'bad'; // contradiction downstream
      if (count === 1) return 'ok'; // propagation would have fixed it
      if (!best || count < best.count) best = { isRow, index, count };
      return best.count === 2 ? 'done' : 'ok'; // 2 is the narrowest possible
    };
    for (let y = 0; y < H; y++) {
      const off = y * W;
      for (let x = 0; x < W; x++) line[x] = this.grid[off + x]!;
      const st = consider(true, y, this.rows[y]!, W);
      if (st === 'bad') return null;
      if (st === 'done') break;
    }
    if (!best || best.count > 2) {
      for (let x = 0; x < W; x++) {
        for (let y = 0; y < H; y++) line[y] = this.grid[y * W + x]!;
        const st = consider(false, x, this.cols[x]!, H);
        if (st === 'bad') return null;
        if (st === 'done') break;
      }
    }
    if (!best) return null;
    // Branch on the whole line's placements while the choice is narrow;
    // a wide line goes to probing and balanced-cell branching instead.
    if (best.count <= 128) {
      const n = best.isRow ? W : H;
      if (best.isRow) {
        const off = best.index * W;
        for (let x = 0; x < W; x++) line[x] = this.grid[off + x]!;
      } else {
        for (let y = 0; y < H; y++) line[y] = this.grid[y * W + best.index]!;
      }
      const placements: Int8Array[] = [];
      enumeratePlacements(best.isRow ? this.rows[best.index]! : this.cols[best.index]!, line, n, best.count + 1, placements, this.work);
      if (placements.length === 0) return null;
      return { kind: 'placements', isRow: best.isRow, index: best.index, placements };
    }
    return { kind: 'wide', isRow: best.isRow, index: best.index };
  }

  /**
   * Probe one line: for each of its unknown cells, try FILLED and EMPTY
   * with full propagation. A value that contradicts fixes the cell to the
   * other value; a value that solves the grid keeps that grid.
   * Returns 'solved', 'changed', 'none' or 'contradiction'.
   */
  probeLine(isRow: boolean, index: number): 'solved' | 'changed' | 'none' | 'contradiction' {
    const { width: W, height: H } = this;
    const cellsIdx: number[] = [];
    if (isRow) {
      const off = index * W;
      for (let x = 0; x < W; x++) if (this.grid[off + x] === UNKNOWN) cellsIdx.push(off + x);
    } else {
      for (let y = 0; y < H; y++) if (this.grid[y * W + index] === UNKNOWN) cellsIdx.push(y * W + index);
    }
    let changed = false;
    for (const cell of cellsIdx) {
      if (this.exhausted || this.work.count > this.budget) {
        this.exhausted = true;
        break;
      }
      const saved = this.grid.slice();
      let contraFill = false;
      let contraEmpty = false;
      let solvedByFill = false;
      let solvedByEmpty = false;
      this.grid[cell] = FILLED;
      if (!this.propagate()) contraFill = true;
      else if (!this.exhausted && this.isSolved()) solvedByFill = true;
      this.grid.set(saved);
      if (this.exhausted) break;
      this.grid[cell] = EMPTY;
      if (!this.propagate()) contraEmpty = true;
      else if (!this.exhausted && this.isSolved()) solvedByEmpty = true;
      const hitBudget = this.exhausted;
      this.grid.set(saved);
      if (hitBudget) break;
      if (contraFill && contraEmpty) return 'contradiction';
      if (solvedByFill) {
        this.grid[cell] = FILLED;
        this.propagate();
        return 'solved';
      }
      if (solvedByEmpty) {
        this.grid[cell] = EMPTY;
        this.propagate();
        return 'solved';
      }
      if (contraFill) {
        this.grid[cell] = EMPTY;
        changed = true;
      } else if (contraEmpty) {
        this.grid[cell] = FILLED;
        changed = true;
      }
    }
    if (changed) {
      if (!this.propagate()) return 'contradiction';
      if (this.isSolved()) return 'solved';
      return 'changed';
    }
    return 'none';
  }

  /**
   * The most balanced unknown cell of a line: the one filled in closest
   * to half of the line's consistent placements. Returns the grid index
   * and which value to try first (the likelier one).
   */
  balancedCell(isRow: boolean, index: number): { cell: number; first: number } | null {
    const { width: W, height: H } = this;
    const line = this.scratch.line;
    let clue: number[];
    let n: number;
    if (isRow) {
      n = W;
      clue = this.rows[index]!;
      const off = index * W;
      for (let x = 0; x < W; x++) line[x] = this.grid[off + x]!;
    } else {
      n = H;
      clue = this.cols[index]!;
      for (let y = 0; y < H; y++) line[y] = this.grid[y * W + index]!;
    }
    this.work.count += 3 * (clue.length + 1) * (n + 1);
    const { total, fill } = lineFillCounts(clue, line, n, this.scratch);
    if (total <= 0) return null;
    let bestCell = -1;
    let bestScore = Infinity;
    let bestFirst = FILLED;
    for (let j = 0; j < n; j++) {
      if (line[j] !== UNKNOWN) continue;
      const f = fill[j]!;
      const score = Math.abs(f - total / 2);
      if (score < bestScore) {
        bestScore = score;
        bestCell = j;
        bestFirst = f >= total / 2 ? FILLED : EMPTY;
      }
    }
    if (bestCell < 0) return null;
    const cell = isRow ? index * W + bestCell : bestCell * W + index;
    return { cell, first: bestFirst };
  }

  /** Depth-first search over line placements. True when a solution is found. */
  dfs(depth: number): boolean {
    if (!this.propagate()) return false;
    if (this.exhausted) return false;
    if (this.isSolved()) return true;
    if (depth > 10000) return false;
    const branch = this.pickBranch();
    if (branch === null) {
      // Contradiction, or a fully resolved grid: fall back to the first
      // unknown cell of the grid.
      let cell = -1;
      for (let i = 0; i < this.grid.length; i++) {
        if (this.grid[i] === UNKNOWN) {
          cell = i;
          break;
        }
      }
      if (cell < 0) return this.isSolved();
      const saved = this.grid.slice();
      for (const value of [FILLED, EMPTY]) {
        this.grid.set(saved);
        this.grid[cell] = value;
        if (this.dfs(depth + 1)) return true;
        if (this.exhausted) return false;
      }
      this.grid.set(saved);
      return false;
    }
    if (branch.kind === 'placements') {
      const saved = this.grid.slice();
      const { width: W } = this;
      for (const placement of branch.placements) {
        this.grid.set(saved);
        if (branch.isRow) {
          const off = branch.index * W;
          for (let x = 0; x < W; x++) this.grid[off + x] = placement[x]!;
        } else {
          const x = branch.index;
          for (let y = 0; y < this.height; y++) this.grid[y * W + x] = placement[y]!;
        }
        if (this.dfs(depth + 1)) return true;
        if (this.exhausted) return false;
      }
      this.grid.set(saved);
      return false;
    }
    // Wide line: probe it first; probing may fix cells or solve the grid.
    const probe = this.probeLine(branch.isRow, branch.index);
    if (probe === 'solved') return true;
    if (probe === 'contradiction') return false;
    if (probe === 'changed') return this.dfs(depth);
    if (this.exhausted) return false;
    // Probing fixed nothing: branch on the line's most balanced cell.
    const pick = this.balancedCell(branch.isRow, branch.index);
    if (pick === null) return false;
    const saved = this.grid.slice();
    const order = pick.first === FILLED ? [FILLED, EMPTY] : [EMPTY, FILLED];
    for (const value of order) {
      this.grid.set(saved);
      this.grid[pick.cell] = value;
      if (this.dfs(depth + 1)) return true;
      if (this.exhausted) return false;
    }
    this.grid.set(saved);
    return false;
  }

  solve(): boolean {
    return this.dfs(0);
  }

  render(): string {
    const { width: W, height: H } = this;
    const out: string[] = [];
    for (let y = 0; y < H; y++) {
      let row = '';
      for (let x = 0; x < W; x++) row += this.grid[y * W + x] === FILLED ? '#' : '.';
      out.push(row);
    }
    return out.join('\n') + '\n';
  }
}

function solvePuzzle(puzzle: Puzzle, budget: number): { text: string; solved: boolean; work: number } {
  const solver = new Solver(puzzle, budget);
  const solved = solver.solve();
  return { text: solver.render(), solved, work: solver.work.count };
}

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Total deterministic work budget across the set, counted in DP-table
// cells (one line solve is ~4 tables). Puzzles are answered smallest
// first so a hard large puzzle cannot starve the small ones; each puzzle
// may use up to its size-proportional share, doubled, of the remaining
// budget.
const TOTAL_WORK_BUDGET = 1_000_000_000;

const ids = readdirSync(INPUT).sort();
const puzzles: { id: string; puzzle: Puzzle }[] = [];
for (const id of ids) {
  try {
    const text = readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8');
    puzzles.push({ id, puzzle: parsePuzzle(text) });
  } catch {
    // Not a puzzle directory; skip it.
  }
}
puzzles.sort((a, b) => a.puzzle.width * a.puzzle.height - b.puzzle.width * b.puzzle.height);

const totalCells = puzzles.reduce((sum, p) => sum + p.puzzle.width * p.puzzle.height, 0);
let workLeft = TOTAL_WORK_BUDGET;
for (const { id, puzzle } of puzzles) {
  const cells = puzzle.width * puzzle.height;
  const share = totalCells > 0 ? Math.floor((workLeft * cells) / totalCells) : workLeft;
  const budget = Math.max(100_000_000, Math.min(workLeft, share * 2));
  const result = solvePuzzle(puzzle, budget);
  workLeft -= Math.min(result.work, budget);
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), result.text);
}
