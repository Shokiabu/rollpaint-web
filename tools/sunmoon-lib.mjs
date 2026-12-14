// Sun & Moon: exact solver (counts solutions, stops at a limit) and a human-style solver that records every step.
//
// Grid 6x6, row by row. Values: 0 empty, 1 sun, 2 moon.
// Rules: every row and column has 3 suns and 3 moons; never 3 of the same in a row (across or down);
// a sign between two neighbours: "=" same symbol, "x" different symbols; givens are locked.
// A level: givens = 36-char string, signs = [[a, b, "=" | "x"], ...] with a < b and a, b orthogonal neighbours.

export const N = 6;
export const SUN = 1, MOON = 2;
export const SYMBOL = { 1: "sun", 2: "moon" };
const opp = (v) => 3 - v;

export const TECHNIQUES = {
  "pair": { level: 1, name: "Pair" },
  "gap": { level: 1, name: "Gap" },
  "sign": { level: 1, name: "Sign" },
  "full": { level: 1, name: "Full line" },
  "sign-count": { level: 2, name: "Sign count" },
  "line-few": { level: 2, name: "Finish a short line" },
  "line-all": { level: 3, name: "Line check" },
  "chain": { level: 3, name: "Chain" },
};

export const LINES = [];
for (let r = 0; r < N; r++) LINES.push({ kind: "row", k: r, cells: [...Array(N).keys()].map((c) => r * N + c) });
for (let c = 0; c < N; c++) LINES.push({ kind: "col", k: c, cells: [...Array(N).keys()].map((r) => r * N + c) });

// All valid lines: 3 suns, 3 moons, no triple. (14 of them)
export const PATTERNS = [];
for (let m = 0; m < 64; m++) {
  const p = [...Array(N).keys()].map((i) => ((m >> i) & 1 ? SUN : MOON));
  if (p.filter((v) => v === SUN).length !== 3) continue;
  let ok = true;
  for (let i = 2; i < N; i++) if (p[i] === p[i - 1] && p[i] === p[i - 2]) ok = false;
  if (ok) PATTERNS.push(p);
}

const at = (i) => `row ${Math.floor(i / N) + 1}, column ${(i % N) + 1}`;
const lineName = (L) => `${L.kind === "row" ? "row" : "column"} ${L.k + 1}`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const signWord = (t) => (t === "=" ? "'='" : "'x'");

export function parse(givens) {
  return [...givens].map(Number);
}

// Does a full grid satisfy every rule (and agree with givens and signs)?
export function isValidSolution(solution, givens, signs) {
  const g = typeof solution === "string" ? parse(solution) : solution;
  if (g.length !== N * N || g.some((v) => v !== SUN && v !== MOON)) return false;
  for (const L of LINES) {
    const vs = L.cells.map((i) => g[i]);
    if (vs.filter((v) => v === SUN).length !== 3) return false;
    for (let i = 2; i < N; i++) if (vs[i] === vs[i - 1] && vs[i] === vs[i - 2]) return false;
  }
  const giv = parse(givens);
  for (let i = 0; i < N * N; i++) if (giv[i] && giv[i] !== g[i]) return false;
  for (const [a, b, t] of signs) if ((g[a] === g[b]) !== (t === "=")) return false;
  return true;
}

// ---------- exact solver ----------

export function countSolutions(givens, signs, limit = 2) {
  const giv = typeof givens === "string" ? parse(givens) : givens;
  const signAt = new Map();
  for (const [a, b, t] of signs) signAt.set(a * 100 + b, t);
  const grid = new Array(N * N).fill(0);
  let count = 0, first = null;
  const rowOk = (r, p) => {
    for (let c = 0; c < N; c++) {
      const i = r * N + c;
      if (giv[i] && giv[i] !== p[c]) return false;
    }
    for (let c = 1; c < N; c++) {
      const a = r * N + c - 1, t = signAt.get(a * 100 + a + 1);
      if (t && (p[c - 1] === p[c]) !== (t === "=")) return false;
    }
    if (r > 0) {
      for (let c = 0; c < N; c++) {
        const a = (r - 1) * N + c, t = signAt.get(a * 100 + a + N);
        if (t && (grid[a] === p[c]) !== (t === "=")) return false;
      }
    }
    for (let c = 0; c < N; c++) {
      let suns = p[c] === SUN ? 1 : 0;
      for (let rr = 0; rr < r; rr++) if (grid[rr * N + c] === SUN) suns++;
      const moons = r + 1 - suns;
      if (suns > 3 || moons > 3) return false;
      if (r >= 2 && grid[(r - 1) * N + c] === p[c] && grid[(r - 2) * N + c] === p[c]) return false;
    }
    return true;
  };
  const go = (r) => {
    if (count >= limit) return;
    if (r === N) { count++; if (!first) first = grid.slice(); return; }
    for (const p of PATTERNS) {
      if (!rowOk(r, p)) continue;
      for (let c = 0; c < N; c++) grid[r * N + c] = p[c];
      go(r + 1);
      if (count >= limit) return;
    }
    for (let c = 0; c < N; c++) grid[r * N + c] = 0;
  };
  go(0);
  return { count, solution: first };
}

// ---------- human-style solver ----------

function lineOptions(g, L, signs) {
  // patterns that agree with the known cells and every sign inside this line
  const pos = new Map(L.cells.map((c, j) => [c, j]));
  const inner = signs.filter(([a, b]) => pos.has(a) && pos.has(b));
  return PATTERNS.filter((p) =>
    L.cells.every((c, j) => !g[c] || g[c] === p[j]) &&
    inner.every(([a, b, t]) => (p[pos.get(a)] === p[pos.get(b)]) === (t === "=")));
}

export function humanSolve(givens, signs, maxLevel = 3) {
  const g = typeof givens === "string" ? parse(givens) : givens.slice();
  const steps = [];
  const signsOf = (cells) => signs.filter(([a, b]) => cells.includes(a) && cells.includes(b));

  const pair = () => {
    for (const L of LINES) {
      const c = L.cells;
      for (let j = 0; j + 1 < N; j++) {
        const v = g[c[j]];
        if (!v || g[c[j + 1]] !== v) continue;
        const ends = [c[j - 1], c[j + 2]].filter((x) => x !== undefined && !g[x]);
        if (!ends.length) continue;
        return { tech: "pair", place: ends.map((x) => [x, opp(v)]),
          text: `${cap(lineName(L))} has two ${SYMBOL[v]}s side by side, so the cell${ends.length > 1 ? "s" : ""} next to them must be ${ends.length > 1 ? SYMBOL[opp(v)] + "s" : "a " + SYMBOL[opp(v)]}.` };
      }
    }
    return null;
  };
  const gap = () => {
    for (const L of LINES) {
      const c = L.cells;
      for (let j = 0; j + 2 < N; j++) {
        const v = g[c[j]];
        if (!v || g[c[j + 2]] !== v || g[c[j + 1]]) continue;
        return { tech: "gap", place: [[c[j + 1], opp(v)]],
          text: `In ${lineName(L)} there are ${SYMBOL[v]}s on both sides of ${at(c[j + 1])}, so it must be a ${SYMBOL[opp(v)]} (no three in a row).` };
      }
    }
    return null;
  };
  const sign = () => {
    for (let s = 0; s < signs.length; s++) {
      const [a, b, t] = signs[s];
      if (!!g[a] === !!g[b]) continue;
      const [known, free] = g[a] ? [a, b] : [b, a];
      const v = t === "=" ? g[known] : opp(g[known]);
      return { tech: "sign", place: [[free, v]], signs: [s],
        text: `The ${signWord(t)} sign next to ${at(free)} links it to a ${SYMBOL[g[known]]}, so it is a ${SYMBOL[v]}.` };
    }
    return null;
  };
  const full = () => {
    for (const L of LINES) {
      for (const v of [SUN, MOON]) {
        if (L.cells.filter((c) => g[c] === v).length !== 3) continue;
        const rest = L.cells.filter((c) => !g[c]);
        if (!rest.length) continue;
        return { tech: "full", place: rest.map((c) => [c, opp(v)]),
          text: `${cap(lineName(L))} already has 3 ${SYMBOL[v]}s, so the rest of it is ${SYMBOL[opp(v)]}s.` };
      }
    }
    return null;
  };
  const signCount = () => {
    for (const L of LINES) {
      const empty = L.cells.filter((c) => !g[c]);
      if (!empty.length) continue;
      const need = { 1: 3 - L.cells.filter((c) => g[c] === SUN).length, 2: 3 - L.cells.filter((c) => g[c] === MOON).length };
      const inside = signs.map((s, idx) => [...s, idx]).filter(([a, b]) => empty.includes(a) && empty.includes(b));
      for (const [a, b, t, idx] of inside) {
        if (t !== "=") continue;
        for (const v of [SUN, MOON]) {
          if (need[v] < 2) {
            return { tech: "sign-count", place: [[a, opp(v)], [b, opp(v)]], signs: [idx],
              text: `${cap(lineName(L))} needs only ${need[v]} more ${SYMBOL[v]}${need[v] === 1 ? "" : "s"}, so its '=' pair can't be ${SYMBOL[v]}s: both are ${SYMBOL[opp(v)]}s.` };
          }
        }
      }
      const xs = inside.filter(([, , t]) => t === "x");
      // disjoint 'x' pairs each use one sun and one moon
      const used = new Set(), xp = [];
      for (const s of xs) if (!used.has(s[0]) && !used.has(s[1])) { used.add(s[0]); used.add(s[1]); xp.push(s); }
      if (!xp.length) continue;
      const others = empty.filter((c) => !used.has(c));
      if (!others.length) continue;
      for (const v of [SUN, MOON]) {
        if (need[v] === xp.length) {
          return { tech: "sign-count", place: others.map((c) => [c, opp(v)]), signs: xp.map((s) => s[3]),
            text: `${cap(lineName(L))} needs ${need[v]} more ${SYMBOL[v]}${need[v] === 1 ? "" : "s"} and its ${xp.length === 1 ? "'x' pair takes one" : xp.length + " 'x' pairs take one each"}, so its other free cells are ${SYMBOL[opp(v)]}s.` };
        }
      }
    }
    return null;
  };
  const lineCheck = (maxEmpty, tech) => () => {
    for (const L of LINES) {
      const empty = L.cells.filter((c) => !g[c]);
      if (!empty.length || empty.length > maxEmpty) continue;
      const opts = lineOptions(g, L, signs);
      if (!opts.length) continue;
      for (const c of empty) {
        const j = L.cells.indexOf(c);
        const v = opts[0][j];
        if (opts.every((p) => p[j] === v)) {
          // signs that matter: without them this cell would no longer be forced
          const used = signsOf(L.cells).map((s) => signs.indexOf(s)).filter((k) => {
            const o = lineOptions(g, L, signs.filter((_, x) => x !== k));
            return !o.every((p) => p[j] === v);
          });
          return { tech, place: [[c, v]], signs: used,
            text: opts.length === 1
              ? `${cap(lineName(L))} can only be finished one way (3 suns, 3 moons, no three in a row${used.length ? ", every sign kept" : ""}), so ${at(c)} is a ${SYMBOL[v]}.`
              : `${cap(lineName(L))} can be finished in ${opts.length} ways, and in every one of them ${at(c)} is a ${SYMBOL[v]}.` };
        }
      }
    }
    return null;
  };
  // Try a symbol in a cell and follow only the simple rules; if that breaks a rule, the cell must be the other one.
  const chain = () => {
    for (let c = 0; c < N * N; c++) {
      if (g[c]) continue;
      for (const v of [SUN, MOON]) {
        const t = g.slice();
        t[c] = v;
        if (simpleContradiction(t, signs)) {
          return { tech: "chain", place: [[c, opp(v)]],
            text: `A ${SYMBOL[v]} at ${at(c)} would soon force three in a row or break a count, so it must be a ${SYMBOL[opp(v)]}.` };
        }
      }
    }
    return null;
  };

  const tiers = [[pair, gap, sign, full], [signCount, lineCheck(3, "line-few")], [lineCheck(N, "line-all"), chain]];
  for (;;) {
    if (g.every((v) => v)) break;
    let step = null;
    for (let lv = 0; lv < Math.min(maxLevel, tiers.length) && !step; lv++) {
      for (const f of tiers[lv]) { step = f(); if (step) break; }
    }
    if (!step) break;
    step.level = TECHNIQUES[step.tech].level;
    for (const [c, v] of step.place) g[c] = v;
    steps.push(step);
  }
  const solved = g.every((v) => v) && isValidSolution(g, typeof givens === "string" ? givens : givens.join(""), signs);
  return { solved, steps, grid: g, level: steps.reduce((m, x) => Math.max(m, x.level), 0) };
}

// Simple rules only (pairs, gaps, signs, full lines), repeated; true if the grid breaks a rule.
function simpleContradiction(t, signs) {
  for (let round = 0; round < 40; round++) {
    // check
    for (const L of LINES) {
      const vs = L.cells.map((c) => t[c]);
      if (vs.filter((v) => v === SUN).length > 3 || vs.filter((v) => v === MOON).length > 3) return true;
      for (let j = 2; j < N; j++) if (vs[j] && vs[j] === vs[j - 1] && vs[j] === vs[j - 2]) return true;
    }
    for (const [a, b, s] of signs) if (t[a] && t[b] && (t[a] === t[b]) !== (s === "=")) return true;
    // one simple move
    let moved = false;
    for (const L of LINES) {
      const c = L.cells;
      for (let j = 0; j < N && !moved; j++) {
        if (t[c[j]]) continue;
        for (const v of [SUN, MOON]) {
          const two = (j >= 2 && t[c[j - 1]] === v && t[c[j - 2]] === v) || (j + 2 < N && t[c[j + 1]] === v && t[c[j + 2]] === v) ||
            (j >= 1 && j + 1 < N && t[c[j - 1]] === v && t[c[j + 1]] === v);
          if (two) { t[c[j]] = opp(v); moved = true; break; }
        }
      }
      if (moved) break;
      for (const v of [SUN, MOON]) {
        if (c.filter((x) => t[x] === v).length === 3 && c.some((x) => !t[x])) {
          for (const x of c) if (!t[x]) t[x] = opp(v);
          moved = true; break;
        }
      }
      if (moved) break;
    }
    if (!moved) {
      for (const [a, b, s] of signs) {
        if (!!t[a] === !!t[b]) continue;
        const [k, f] = t[a] ? [a, b] : [b, a];
        t[f] = s === "=" ? t[k] : opp(t[k]);
        moved = true; break;
      }
    }
    if (!moved) return false;
  }
  return false;
}

export function randomSolution(rng) {
  for (;;) {
    const order = PATTERNS.map((p) => [rng(), p]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const grid = [];
    const go = (r) => {
      if (r === N) return true;
      for (const p of order.slice(Math.floor(rng() * 14)).concat(order)) {
        let ok = true;
        for (let c = 0; c < N && ok; c++) {
          let suns = p[c] === SUN ? 1 : 0;
          for (let rr = 0; rr < r; rr++) if (grid[rr * N + c] === SUN) suns++;
          if (suns > 3 || r + 1 - suns > 3) ok = false;
          if (r >= 2 && grid[(r - 1) * N + c] === p[c] && grid[(r - 2) * N + c] === p[c]) ok = false;
        }
        if (!ok) continue;
        for (let c = 0; c < N; c++) grid[r * N + c] = p[c];
        if (go(r + 1)) return true;
      }
      grid.length = r * N;
      return false;
    };
    if (go(0)) return grid;
  }
}
