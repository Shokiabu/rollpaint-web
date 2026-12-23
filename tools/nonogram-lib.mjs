// Nonogram: exact solver (counts solutions, stops at a limit) and a human-style solver that records every step.
//
// Grid n x n, row by row. Solution values: 1 filled, 0 empty. While solving: 0 unknown, 1 filled, 2 empty.
// Clues: rows[r] / cols[c] = lengths of the filled blocks in order ([] = an empty line).
// A level: rows, cols, solution = n*n string of 0/1.

export const TECHNIQUES = {
  "zero": { level: 1, name: "Empty line" },
  "fit": { level: 1, name: "Exact fit" },
  "finish": { level: 1, name: "Line complete" },
  "overlap": { level: 1, name: "Overlap" },
  "line": { level: 2, name: "Line logic" },
  "probe": { level: 3, name: "What-if" },
};

export function cluesOf(n, solution) {
  const g = typeof solution === "string" ? [...solution].map(Number) : solution;
  const run = (cells) => {
    const out = [];
    let k = 0;
    for (const i of cells) {
      if (g[i]) k++;
      else if (k) { out.push(k); k = 0; }
    }
    if (k) out.push(k);
    return out;
  };
  const rows = [], cols = [];
  for (let r = 0; r < n; r++) rows.push(run(lineCells(n, r)));
  for (let c = 0; c < n; c++) cols.push(run(lineCells(n, n + c)));
  return { rows, cols };
}

/** Cells of line L: 0..n-1 are rows, n..2n-1 are columns. */
export function lineCells(n, L) {
  const out = [];
  for (let k = 0; k < n; k++) out.push(L < n ? L * n + k : k * n + (L - n));
  return out;
}

const cache = new Map();
/** Every way to place the blocks of `clue` in a line of n cells (arrays of 0/1). */
export function placements(clue, n) {
  const key = n + ":" + clue.join(",");
  if (cache.has(key)) return cache.get(key);
  const out = [];
  const line = new Array(n).fill(0);
  const go = (b, from) => {
    if (b === clue.length) { out.push(line.slice()); return; }
    const len = clue[b];
    let rest = 0;
    for (let j = b + 1; j < clue.length; j++) rest += clue[j] + 1;
    for (let s = from; s + len + rest <= n; s++) {
      for (let k = 0; k < len; k++) line[s + k] = 1;
      go(b + 1, s + len + 1);
      for (let k = 0; k < len; k++) line[s + k] = 0;
    }
  };
  go(0, 0);
  cache.set(key, out);
  return out;
}

/**
 * What one line proves on its own. state: 0 unknown, 1 filled, 2 empty.
 * Returns { fill, cross } (positions in the line that are unknown now) or null if no placement fits.
 */
export function lineDeduce(clue, state) {
  const n = state.length;
  let can1 = null, can0 = null, any = false;
  for (const p of placements(clue, n)) {
    let ok = true;
    for (let i = 0; i < n; i++) {
      if ((state[i] === 1 && !p[i]) || (state[i] === 2 && p[i])) { ok = false; break; }
    }
    if (!ok) continue;
    if (!any) { can1 = new Array(n).fill(false); can0 = new Array(n).fill(false); any = true; }
    for (let i = 0; i < n; i++) { if (p[i]) can1[i] = true; else can0[i] = true; }
  }
  if (!any) return null;
  const fill = [], cross = [];
  for (let i = 0; i < n; i++) {
    if (state[i] !== 0) continue;
    if (!can0[i]) fill.push(i);
    else if (!can1[i]) cross.push(i);
  }
  return { fill, cross };
}

/** Is the line (0 unknown / 1 filled / 2 empty) still possible for its clue? */
export function lineFits(clue, state) {
  return lineDeduce(clue, state) !== null;
}

/** Does a full 0/1 grid match every clue? */
export function isValidSolution(n, rows, cols, solution) {
  const g = typeof solution === "string" ? [...solution].map(Number) : solution;
  if (g.length !== n * n || g.some((v) => v !== 0 && v !== 1)) return false;
  const c = cluesOf(n, g);
  return JSON.stringify(c.rows) === JSON.stringify(rows) && JSON.stringify(c.cols) === JSON.stringify(cols);
}

const clueOf = (n, rows, cols, L) => (L < n ? rows[L] : cols[L - n]);

/**
 * Line-by-line propagation until nothing changes. Mutates grid. Returns -1 when consistent,
 * otherwise the index of the line that can no longer fit its clue.
 */
function propagate(n, rows, cols, grid, start = null) {
  const queued = new Array(2 * n).fill(false);
  const queue = [];
  const push = (L) => { if (!queued[L]) { queued[L] = true; queue.push(L); } };
  if (start) for (const L of start) push(L); else for (let L = 0; L < 2 * n; L++) push(L);
  while (queue.length) {
    const L = queue.shift();
    queued[L] = false;
    const cells = lineCells(n, L);
    const d = lineDeduce(clueOf(n, rows, cols, L), cells.map((i) => grid[i]));
    if (!d) return L;
    for (const k of d.fill) { const i = cells[k]; grid[i] = 1; push(L < n ? n + (i % n) : Math.floor(i / n)); }
    for (const k of d.cross) { const i = cells[k]; grid[i] = 2; push(L < n ? n + (i % n) : Math.floor(i / n)); }
  }
  return -1;
}

const linesOfCell = (n, i) => [Math.floor(i / n), n + (i % n)];

// ---------- exact solver ----------

export function countSolutions(n, rows, cols, limit = 2) {
  let count = 0, first = null;
  const go = (grid, start) => {
    if (count >= limit) return;
    if (propagate(n, rows, cols, grid, start) >= 0) return;
    const i = grid.indexOf(0);
    if (i < 0) {
      count++;
      if (!first) first = grid.map((v) => (v === 1 ? 1 : 0));
      return;
    }
    for (const v of [1, 2]) {
      const g2 = grid.slice();
      g2[i] = v;
      go(g2, linesOfCell(n, i));
    }
  };
  go(new Array(n * n).fill(0), null);
  return { count, solution: first };
}

// ---------- human-style solver ----------

export const lineName = (n, L) => (L < n ? `row ${L + 1}` : `column ${L - n + 1}`);
export const clueText = (clue) => (clue.length ? clue.join(" ") : "0");
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const at = (n, i) => `row ${Math.floor(i / n) + 1}, column ${(i % n) + 1}`;

/** "its squares in columns 2–4 and 7" for positions (0-based) along a row; rows for a column. */
export function spots(n, L, ks) {
  const word = L < n ? "column" : "row";
  const sorted = [...ks].sort((a, b) => a - b);
  const parts = [];
  for (let j = 0; j < sorted.length; j++) {
    let e = j;
    while (e + 1 < sorted.length && sorted[e + 1] === sorted[e] + 1) e++;
    if (e === j + 1) parts.push(`${sorted[j] + 1}`, `${sorted[e] + 1}`);
    else parts.push(e === j ? `${sorted[j] + 1}` : `${sorted[j] + 1}–${sorted[e] + 1}`);
    j = e;
  }
  const list = parts.length === 1 ? parts[0] : parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
  const many = sorted.length > 1;
  return `its square${many ? "s" : ""} in ${word}${many ? "s" : ""} ${list}`;
}

function lineStep(n, rows, cols, grid, L, tech) {
  const clue = clueOf(n, rows, cols, L);
  const cells = lineCells(n, L);
  const state = cells.map((i) => grid[i]);
  if (!state.includes(0)) return null;
  const sum = clue.reduce((a, b) => a + b, 0);
  let d = null;
  if (tech === "zero") {
    if (clue.length) return null;
    d = { fill: [], cross: state.map((v, k) => (v === 0 ? k : -1)).filter((k) => k >= 0) };
  } else if (tech === "fit") {
    if (!clue.length || sum + clue.length - 1 !== n) return null;
    d = lineDeduce(clue, new Array(n).fill(0));
    d = { fill: d.fill.filter((k) => state[k] === 0), cross: d.cross.filter((k) => state[k] === 0) };
  } else if (tech === "finish") {
    if (!clue.length || state.filter((v) => v === 1).length !== sum) return null;
    const ld = lineDeduce(clue, state);
    if (!ld || ld.fill.length) return null;
    d = ld;
  } else if (tech === "overlap") {
    const blank = lineDeduce(clue, new Array(n).fill(0));
    d = { fill: blank.fill.filter((k) => state[k] === 0), cross: blank.cross.filter((k) => state[k] === 0) };
  } else {
    d = lineDeduce(clue, state);
  }
  if (!d || (!d.fill.length && !d.cross.length)) return null;
  const name = lineName(n, L), c = clueText(clue);
  const filled = d.fill.length ? spots(n, L, d.fill) : "", empty = d.cross.length ? spots(n, L, d.cross) : "";
  const is = (ks) => (ks.length > 1 ? "are" : "is");
  let text;
  if (tech === "zero") text = `${cap(name)} has clue 0, so every square in it is empty.`;
  else if (tech === "fit") {
    text = clue.length === 1
      ? `${cap(name)}'s clue ${c} fills the whole ${L < n ? "row" : "column"}.`
      : `${cap(name)}'s clue ${c} fills it exactly (blocks plus one gap between each), so the whole ${L < n ? "row" : "column"} is known.`;
  }
  else if (tech === "finish") text = `${cap(name)} already has all its filled squares (${c}), so ${empty} ${is(d.cross)} empty.`;
  else if (tech === "overlap") {
    text = `${cap(name)} (${c}): however its ${clue.length > 1 ? "blocks slide" : "block slides"}, ${filled} ${is(d.fill)} always covered, so ${d.fill.length > 1 ? "they're" : "it's"} filled.`;
    if (d.cross.length) text = text.slice(0, -1) + `, and ${empty} ${is(d.cross)} empty.`;
  } else {
    const parts = [filled && `${filled} must be filled`, empty && `${empty} must be empty`].filter(Boolean);
    text = `${cap(name)} (${c}): with the squares already marked, ${clue.length > 1 ? "the blocks only fit" : "the block only fits"} one way here, so ${parts.join(" and ")}.`;
  }
  return { tech, level: TECHNIQUES[tech].level, line: L, fill: d.fill.map((k) => cells[k]), cross: d.cross.map((k) => cells[k]), text };
}

function probeStep(n, rows, cols, grid) {
  for (let i = 0; i < n * n; i++) {
    if (grid[i] !== 0) continue;
    for (const v of [1, 2]) {
      const g2 = grid.slice();
      g2[i] = v;
      const bad = propagate(n, rows, cols, g2, linesOfCell(n, i));
      if (bad < 0) continue;
      const other = v === 1 ? 2 : 1;
      const clue = clueText(clueOf(n, rows, cols, bad));
      const text = `What if ${at(n, i)} were ${v === 1 ? "filled" : "empty"}? Following the squares that forces, ${lineName(n, bad)} (${clue}) could no longer fit its clue. So it's ${other === 1 ? "filled" : "empty"}.`;
      return { tech: "probe", level: 3, line: bad, cell: i, fill: other === 1 ? [i] : [], cross: other === 2 ? [i] : [], text };
    }
  }
  return null;
}

const ORDER = ["zero", "fit", "finish", "overlap", "line"];

/**
 * Solves like a person: always the simplest technique that makes progress, one line (or one what-if) per step.
 * Returns { solved, level, steps, grid (0/1) }.
 */
export function humanSolve(n, rows, cols, maxLevel = 3) {
  const grid = new Array(n * n).fill(0);
  const steps = [];
  let level = 0;
  for (;;) {
    if (!grid.includes(0)) break;
    let step = null;
    for (const tech of ORDER) {
      if (TECHNIQUES[tech].level > maxLevel) break;
      for (let L = 0; L < 2 * n && !step; L++) step = lineStep(n, rows, cols, grid, L, tech);
      if (step) break;
    }
    if (!step && maxLevel >= 3) step = probeStep(n, rows, cols, grid);
    if (!step) return { solved: false, level, steps, grid: grid.map((v) => (v === 1 ? 1 : 0)) };
    for (const i of step.fill) grid[i] = 1;
    for (const i of step.cross) grid[i] = 2;
    level = Math.max(level, step.level);
    steps.push(step);
  }
  return { solved: true, level, steps, grid: grid.map((v) => (v === 1 ? 1 : 0)) };
}
