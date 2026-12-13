// Sudoku solving library used by the offline generator (tools/sudoku-gen.mjs) and the puzzle test.
// Not loaded by the website itself.
//
// A grid is an array of 81 numbers (0 = empty), row by row. Candidates are 9-bit masks: bit (d - 1) means digit d.
//
//   countSolutions(grid, limit)  exact backtracking solver, stops as soon as it has found `limit` solutions
//   humanSolve(grid)             solves like a person: always the simplest technique that makes progress, never guesses
//   rate(grid)                   { level 1-4 or null, difficulty, techniques } from humanSolve

export const DIFFICULTIES = ["easy", "medium", "hard", "expert"];

// ---------- geometry ----------

const rowOf = (i) => (i / 9) | 0;
const colOf = (i) => i % 9;
const boxOf = (i) => ((i / 27) | 0) * 3 + (((i % 9) / 3) | 0);

/** 27 units: rows 0-8, columns 9-17, boxes 18-26. Each is a list of 9 cell indexes. */
export const UNITS = [];
for (let r = 0; r < 9; r++) UNITS.push([...Array(9)].map((_, c) => r * 9 + c));
for (let c = 0; c < 9; c++) UNITS.push([...Array(9)].map((_, r) => r * 9 + c));
for (let b = 0; b < 9; b++) {
  const r0 = ((b / 3) | 0) * 3, c0 = (b % 3) * 3;
  UNITS.push([...Array(9)].map((_, k) => (r0 + ((k / 3) | 0)) * 9 + c0 + (k % 3)));
}
const ROWS = UNITS.slice(0, 9), COLS = UNITS.slice(9, 18), BOXES = UNITS.slice(18);

/** SEES[i * 81 + j] is 1 when cells i and j share a row, column or box (and i != j). */
const SEES = new Uint8Array(81 * 81);
export const PEERS = [];
for (let i = 0; i < 81; i++) {
  const p = [];
  for (let j = 0; j < 81; j++) {
    if (i !== j && (rowOf(i) === rowOf(j) || colOf(i) === colOf(j) || boxOf(i) === boxOf(j))) {
      SEES[i * 81 + j] = 1;
      p.push(j);
    }
  }
  PEERS.push(p);
}
const sees = (i, j) => SEES[i * 81 + j] === 1;

const ALL = 0x1ff;
const bit = (d) => 1 << (d - 1);
export function popcount(m) { let n = 0; while (m) { m &= m - 1; n++; } return n; }
function digitsOf(m) { const out = []; for (let d = 1; d <= 9; d++) if (m & bit(d)) out.push(d); return out; }
function* combinations(arr, k, start = 0, acc = []) {
  if (acc.length === k) { yield acc.slice(); return; }
  for (let i = start; i <= arr.length - (k - acc.length); i++) {
    acc.push(arr[i]);
    yield* combinations(arr, k, i + 1, acc);
    acc.pop();
  }
}

// ---------- conversion ----------

export const toString = (g) => g.join("");
export const fromString = (s) => [...s].map(Number);

// ---------- exact solver ----------

/**
 * Counts solutions by backtracking (most constrained cell first) and stops at `limit`.
 * Returns { count, solution } where solution is the first one found (or null).
 */
export function countSolutions(grid, limit = 2, rng = null) {
  const g = grid.slice();
  const rows = new Int32Array(9), cols = new Int32Array(9), boxes = new Int32Array(9);
  for (let i = 0; i < 81; i++) {
    const d = g[i];
    if (!d) continue;
    const b = bit(d);
    if ((rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]) & b) return { count: 0, solution: null }; // clash in givens
    rows[rowOf(i)] |= b; cols[colOf(i)] |= b; boxes[boxOf(i)] |= b;
  }
  let count = 0, solution = null;
  const search = () => {
    let best = -1, bestMask = 0, bestN = 10;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const m = ALL & ~(rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]);
      const n = popcount(m);
      if (n < bestN) { best = i; bestMask = m; bestN = n; if (n <= 1) break; }
    }
    if (best < 0) { count++; if (!solution) solution = g.slice(); return count >= limit; }
    if (bestN === 0) return false;
    const ds = digitsOf(bestMask);
    if (rng) shuffle(ds, rng);
    const r = rowOf(best), c = colOf(best), bx = boxOf(best);
    for (const d of ds) {
      const b = bit(d);
      g[best] = d; rows[r] |= b; cols[c] |= b; boxes[bx] |= b;
      const stop = search();
      g[best] = 0; rows[r] &= ~b; cols[c] &= ~b; boxes[bx] &= ~b;
      if (stop) return true;
    }
    return false;
  };
  search();
  return { count, solution };
}

/** A random complete, valid grid. */
export function randomSolution(rng) {
  return countSolutions(new Array(81).fill(0), 1, rng).solution;
}

// ---------- random ----------

/** Small seeded PRNG (mulberry32), so the generator gives the same puzzles every run. */
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ---------- human-style solver ----------

class State {
  constructor(grid) {
    this.v = new Array(81).fill(0);
    this.c = new Array(81).fill(ALL);
    this.ok = true;
    for (let i = 0; i < 81; i++) if (grid[i]) this.place(i, grid[i]);
  }
  place(i, d) {
    if (!(this.c[i] & bit(d)) && this.v[i] === 0) this.ok = false;
    this.v[i] = d;
    this.c[i] = 0;
    for (const p of PEERS[i]) {
      if (this.v[p] === d) this.ok = false;
      this.c[p] &= ~bit(d);
    }
  }
  /** Removes candidate mask m from cell i. Returns true if anything changed. */
  elim(i, m) {
    if (this.v[i] || !(this.c[i] & m)) return false;
    this.c[i] &= ~m;
    if (!this.c[i]) this.ok = false;
    return true;
  }
  /** Cells in `unit` that are empty and still allow digit d. */
  where(unit, d) { const b = bit(d); return unit.filter((i) => this.c[i] & b); }
  solved() { return this.v.every((x) => x); }
}

function nakedSingle(s) {
  for (let i = 0; i < 81; i++) {
    if (!s.v[i] && popcount(s.c[i]) === 1) { s.place(i, Math.log2(s.c[i]) + 1); return true; }
  }
  return false;
}

function hiddenSingle(s) {
  for (const unit of UNITS) {
    for (let d = 1; d <= 9; d++) {
      const w = s.where(unit, d);
      if (w.length === 1) { s.place(w[0], d); return true; }
    }
  }
  return false;
}

/** Pointing pairs/triples: a digit's spots in a box all lie on one row or column, so it can go nowhere else on that line. */
function pointing(s) {
  for (let b = 0; b < 9; b++) {
    for (let d = 1; d <= 9; d++) {
      const w = s.where(BOXES[b], d);
      if (w.length < 2) continue;
      for (const [line, keyOf] of [[ROWS, rowOf], [COLS, colOf]]) {
        const k = keyOf(w[0]);
        if (!w.every((i) => keyOf(i) === k)) continue;
        let changed = false;
        for (const i of line[k]) if (boxOf(i) !== b) changed = s.elim(i, bit(d)) || changed;
        if (changed) return true;
      }
    }
  }
  return false;
}

/** Box/line reduction: a digit's spots on a row or column all lie in one box, so it can go nowhere else in that box. */
function boxLine(s) {
  for (const line of [...ROWS, ...COLS]) {
    for (let d = 1; d <= 9; d++) {
      const w = s.where(line, d);
      if (w.length < 2) continue;
      const b = boxOf(w[0]);
      if (!w.every((i) => boxOf(i) === b)) continue;
      let changed = false;
      for (const i of BOXES[b]) if (!line.includes(i)) changed = s.elim(i, bit(d)) || changed;
      if (changed) return true;
    }
  }
  return false;
}

/** Naked subset of size n: n cells in a unit whose candidates together are exactly n digits. */
function nakedSubset(n) {
  return (s) => {
    for (const unit of UNITS) {
      const open = unit.filter((i) => !s.v[i] && popcount(s.c[i]) >= 2 && popcount(s.c[i]) <= n);
      if (open.length < n) continue;
      for (const combo of combinations(open, n)) {
        const m = combo.reduce((acc, i) => acc | s.c[i], 0);
        if (popcount(m) !== n) continue;
        let changed = false;
        for (const i of unit) if (!combo.includes(i)) changed = s.elim(i, m) || changed;
        if (changed) return true;
      }
    }
    return false;
  };
}

/** Hidden subset of size n: n digits that, within a unit, fit only in the same n cells. */
function hiddenSubset(n) {
  return (s) => {
    for (const unit of UNITS) {
      const digits = [];
      for (let d = 1; d <= 9; d++) {
        const k = s.where(unit, d).length;
        if (k >= 2 && k <= n) digits.push(d);
      }
      if (digits.length < n) continue;
      for (const combo of combinations(digits, n)) {
        const cells = new Set(combo.flatMap((d) => s.where(unit, d)));
        if (cells.size !== n) continue;
        const keep = combo.reduce((acc, d) => acc | bit(d), 0);
        let changed = false;
        for (const i of cells) changed = s.elim(i, ALL & ~keep) || changed;
        if (changed) return true;
      }
    }
    return false;
  };
}

/** Fish of size n (2 = X-Wing, 3 = Swordfish): n lines where a digit fits only in the same n cross-lines. */
function fish(n) {
  return (s) => {
    for (let d = 1; d <= 9; d++) {
      for (const [base, cover, coverOf] of [[ROWS, COLS, colOf], [COLS, ROWS, rowOf]]) {
        const lines = [];
        for (const line of base) {
          const w = s.where(line, d);
          if (w.length >= 2 && w.length <= n) lines.push(w);
        }
        if (lines.length < n) continue;
        for (const combo of combinations(lines, n)) {
          const cells = combo.flat();
          const covers = new Set(cells.map(coverOf));
          if (covers.size !== n) continue;
          let changed = false;
          for (const k of covers) for (const i of cover[k]) if (!cells.includes(i)) changed = s.elim(i, bit(d)) || changed;
          if (changed) return true;
        }
      }
    }
    return false;
  };
}

/** XY-Wing: pivot {a,b} sees pincers {a,c} and {b,c}; any cell that sees both pincers can't be c. */
function xyWing(s) {
  for (let p = 0; p < 81; p++) {
    if (s.v[p] || popcount(s.c[p]) !== 2) continue;
    const pm = s.c[p];
    const wings = PEERS[p].filter((i) => !s.v[i] && popcount(s.c[i]) === 2 && popcount(s.c[i] & pm) === 1);
    for (const [x, y] of combinations(wings, 2)) {
      const z = s.c[x] & s.c[y] & ~pm;
      if (!z || popcount(z) !== 1 || (s.c[x] & pm) === (s.c[y] & pm)) continue;
      let changed = false;
      for (let i = 0; i < 81; i++) if (i !== x && i !== y && i !== p && sees(i, x) && sees(i, y)) changed = s.elim(i, z) || changed;
      if (changed) return true;
    }
  }
  return false;
}

/** XYZ-Wing: pivot {a,b,c} sees pincers {a,c} and {b,c}; any cell that sees all three can't be c. */
function xyzWing(s) {
  for (let p = 0; p < 81; p++) {
    if (s.v[p] || popcount(s.c[p]) !== 3) continue;
    const pm = s.c[p];
    const wings = PEERS[p].filter((i) => !s.v[i] && popcount(s.c[i]) === 2 && (s.c[i] & pm) === s.c[i]);
    for (const [x, y] of combinations(wings, 2)) {
      if (s.c[x] === s.c[y]) continue;
      const z = s.c[x] & s.c[y];
      if (popcount(z) !== 1) continue;
      let changed = false;
      for (let i = 0; i < 81; i++) {
        if (i !== x && i !== y && i !== p && sees(i, p) && sees(i, x) && sees(i, y)) changed = s.elim(i, z) || changed;
      }
      if (changed) return true;
    }
  }
  return false;
}

/** In the order a person would try them. `level` 1-4 = easy, medium, hard, expert. */
export const TECHNIQUES = [
  { name: "Naked Single", level: 1, run: nakedSingle },
  { name: "Hidden Single", level: 1, run: hiddenSingle },
  { name: "Pointing Pair", level: 2, run: pointing },
  { name: "Box/Line Reduction", level: 2, run: boxLine },
  { name: "Naked Pair", level: 2, run: nakedSubset(2) },
  { name: "Hidden Pair", level: 2, run: hiddenSubset(2) },
  { name: "Naked Triple", level: 3, run: nakedSubset(3) },
  { name: "Hidden Triple", level: 3, run: hiddenSubset(3) },
  { name: "X-Wing", level: 3, run: fish(2) },
  { name: "XY-Wing", level: 4, run: xyWing },
  { name: "XYZ-Wing", level: 4, run: xyzWing },
  { name: "Swordfish", level: 4, run: fish(3) },
];

/**
 * Solves without guessing, always using the simplest technique that makes progress, then starting over from the
 * simplest. `maxLevel` stops it from using harder techniques (used while digging holes).
 * Returns { solved, grid, techniques: names in TECHNIQUES order, level }.
 */
export function humanSolve(grid, maxLevel = 4) {
  const s = new State(grid);
  const used = new Set();
  while (s.ok && !s.solved()) {
    let progressed = false;
    for (const t of TECHNIQUES) {
      if (t.level > maxLevel) break;
      if (t.run(s)) { used.add(t.name); progressed = true; break; }
    }
    if (!progressed) break;
  }
  const techniques = TECHNIQUES.filter((t) => used.has(t.name));
  const solved = s.ok && s.solved();
  return {
    solved,
    grid: s.v,
    techniques: techniques.map((t) => t.name),
    level: solved ? Math.max(1, ...techniques.map((t) => t.level)) : null,
  };
}

/** Difficulty by the hardest technique needed. level is null if it can't be solved without guessing. */
export function rate(grid) {
  const r = humanSolve(grid);
  return { level: r.level, difficulty: r.level ? DIFFICULTIES[r.level - 1] : null, techniques: r.techniques, grid: r.grid };
}
