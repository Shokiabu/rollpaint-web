// Crowns: exact solver (counts solutions, stops at a limit) and a human-style solver that records every step.
//
// A level: size N, regions = string of N*N digits (region index 0..N-1, row by row), solution[r] = crown column in row r.
// Rules: one crown per row, column and region; crowns never touch, not even diagonally.

export const REGION_NAMES = ["apricot", "sky", "jade", "lemon", "cobalt", "vermilion", "orchid", "stone", "moss", "lavender"];

export const TECHNIQUES = {
  "region-single": { level: 1, name: "Last cell in a region" },
  "row-single": { level: 1, name: "Last cell in a row" },
  "col-single": { level: 1, name: "Last cell in a column" },
  "region-line": { level: 1, name: "Region inside one line" },
  "line-region": { level: 1, name: "Line inside one region" },
  "blocker": { level: 2, name: "Blocking cell" },
  "pair": { level: 2, name: "Region pair" },
  "line-pair": { level: 2, name: "Line pair" },
  "group": { level: 3, name: "Region group" },
  "line-group": { level: 3, name: "Line group" },
  "chain": { level: 3, name: "Dead-end chain" },
};

const at = (r, c) => `row ${r + 1}, column ${c + 1}`;
const list = (xs) => (xs.length <= 1 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1]);

export function geometry(n, regions) {
  const reg = typeof regions === "string" ? [...regions].map(Number) : regions;
  const rows = [], cols = [], regs = [];
  for (let i = 0; i < n; i++) { rows.push([]); cols.push([]); regs.push([]); }
  for (let i = 0; i < n * n; i++) {
    rows[Math.floor(i / n)].push(i);
    cols[i % n].push(i);
    regs[reg[i]].push(i);
  }
  const near = [];
  for (let i = 0; i < n * n; i++) {
    const r = Math.floor(i / n), c = i % n, out = [];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && rr < n && cc >= 0 && cc < n) out.push(rr * n + cc);
    }
    near.push(out);
  }
  // attack[i]: every cell a crown at i rules out
  const attack = [];
  for (let i = 0; i < n * n; i++) {
    const s = new Set([...rows[Math.floor(i / n)], ...cols[i % n], ...regs[reg[i]], ...near[i]]);
    s.delete(i);
    attack.push([...s]);
  }
  return { n, reg, rows, cols, regs, near, attack };
}

// ---------- exact solver ----------

export function countSolutions(n, regions, limit = 2) {
  const g = geometry(n, regions);
  const col = new Array(n).fill(-1);
  const usedCol = new Array(n).fill(false), usedReg = new Array(n).fill(false);
  let count = 0, first = null;
  const go = (r) => {
    if (count >= limit) return;
    if (r === n) { count++; if (!first) first = col.slice(); return; }
    for (let c = 0; c < n; c++) {
      if (usedCol[c]) continue;
      const k = g.reg[r * n + c];
      if (usedReg[k]) continue;
      if (r > 0 && Math.abs(col[r - 1] - c) <= 1) continue;
      usedCol[c] = usedReg[k] = true; col[r] = c;
      go(r + 1);
      usedCol[c] = usedReg[k] = false;
      if (count >= limit) return;
    }
  };
  go(0);
  return { count, solution: first };
}

// All solutions up to a limit (used by the generator to find a second solution to break).
export function solutions(n, regions, limit = 2) {
  const g = geometry(n, regions);
  const col = new Array(n).fill(-1), usedCol = new Array(n).fill(false), usedReg = new Array(n).fill(false);
  const out = [];
  const go = (r) => {
    if (out.length >= limit) return;
    if (r === n) { out.push(col.slice()); return; }
    for (let c = 0; c < n; c++) {
      const k = g.reg[r * n + c];
      if (usedCol[c] || usedReg[k] || (r > 0 && Math.abs(col[r - 1] - c) <= 1)) continue;
      usedCol[c] = usedReg[k] = true; col[r] = c;
      go(r + 1);
      usedCol[c] = usedReg[k] = false;
    }
  };
  go(0);
  return out;
}

// Does a crown column list satisfy every rule?
export function isValidSolution(n, regions, sol) {
  const g = geometry(n, regions);
  if (sol.length !== n) return false;
  const cs = new Set(sol), rs = new Set(sol.map((c, r) => g.reg[r * n + c]));
  if (cs.size !== n || rs.size !== n) return false;
  for (let r = 1; r < n; r++) if (Math.abs(sol[r] - sol[r - 1]) <= 1) return false;
  return sol.every((c) => c >= 0 && c < n);
}

// ---------- human-style solver ----------
// Cell states: 0 free, 1 X (no crown), 2 crown.

const FREE = 0, X = 1, CROWN = 2;

function combos(items, k, start = 0, acc = [], out = []) {
  if (acc.length === k) { out.push(acc.slice()); return out; }
  for (let i = start; i < items.length; i++) { acc.push(items[i]); combos(items, k, i + 1, acc, out); acc.pop(); }
  return out;
}

export function humanSolve(n, regions, maxLevel = 3) {
  const g = geometry(n, regions);
  const s = new Array(n * n).fill(FREE);
  const steps = [];
  const name = (k) => REGION_NAMES[k];
  const free = (cells) => cells.filter((i) => s[i] === FREE);
  const hasCrown = (cells) => cells.some((i) => s[i] === CROWN);
  const rc = (i) => [Math.floor(i / n), i % n];

  const crown = (i) => {
    s[i] = CROWN;
    for (const j of g.attack[i]) if (s[j] === FREE) s[j] = X;
  };
  const units = () => [
    ...g.regs.map((cells, k) => ({ kind: "region", k, cells })),
    ...g.rows.map((cells, k) => ({ kind: "row", k, cells })),
    ...g.cols.map((cells, k) => ({ kind: "col", k, cells })),
  ];
  const unitName = (u) => (u.kind === "region" ? `the ${name(u.k)} region` : `${u.kind === "row" ? "row" : "column"} ${u.k + 1}`);

  // A contradiction: some unit without a crown has no free cell.
  const broken = (st) => {
    for (const cells of [...g.regs, ...g.rows, ...g.cols]) {
      if (!cells.some((i) => st[i] === CROWN) && !cells.some((i) => st[i] === FREE)) return true;
    }
    return false;
  };

  const single = () => {
    for (const u of units()) {
      if (hasCrown(u.cells)) continue;
      const f = free(u.cells);
      if (f.length !== 1) continue;
      const [r, c] = rc(f[0]);
      const tech = u.kind === "region" ? "region-single" : u.kind === "row" ? "row-single" : "col-single";
      const text = u.kind === "region"
        ? `The ${name(u.k)} region has only one free cell left, so its crown goes at ${at(r, c)}.`
        : u.kind === "row"
          ? `Row ${r + 1} has only one free cell left, so its crown goes in column ${c + 1}.`
          : `Column ${c + 1} has only one free cell left, so its crown goes in row ${r + 1}.`;
      return { tech, crown: f[0], text, unit: u.kind, region: g.reg[f[0]], regionSize: g.regs[g.reg[f[0]]].length };
    }
    return null;
  };

  const regionLine = () => {
    for (let k = 0; k < n; k++) {
      if (hasCrown(g.regs[k])) continue;
      const f = free(g.regs[k]);
      if (!f.length) continue;
      for (const [kind, idx, lines] of [["row", (i) => Math.floor(i / n), g.rows], ["col", (i) => i % n, g.cols]]) {
        const ls = new Set(f.map(idx));
        if (ls.size !== 1) continue;
        const L = [...ls][0];
        const marks = free(lines[L]).filter((i) => g.reg[i] !== k);
        if (!marks.length) continue;
        const ln = kind === "row" ? `row ${L + 1}` : `column ${L + 1}`;
        return { tech: "region-line", marks, region: k, text: `Every free cell of the ${name(k)} region is in ${ln}, so that crown takes ${ln} and the other cells in it are out.` };
      }
    }
    for (const [kind, lines] of [["row", g.rows], ["col", g.cols]]) {
      for (let L = 0; L < n; L++) {
        if (hasCrown(lines[L])) continue;
        const f = free(lines[L]);
        if (!f.length) continue;
        const ks = new Set(f.map((i) => g.reg[i]));
        if (ks.size !== 1) continue;
        const k = [...ks][0];
        const marks = free(g.regs[k]).filter((i) => !lines[L].includes(i));
        if (!marks.length) continue;
        const ln = kind === "row" ? `Row ${L + 1}` : `Column ${L + 1}`;
        return { tech: "line-region", marks, region: k, text: `${ln} only has free cells inside the ${name(k)} region, so the ${name(k)} crown must be in ${ln.toLowerCase()} and the rest of that region is out.` };
      }
    }
    return null;
  };

  const blocker = () => {
    const us = units().filter((u) => !hasCrown(u.cells));
    for (let i = 0; i < n * n; i++) {
      if (s[i] !== FREE) continue;
      const hit = new Set(g.attack[i]);
      hit.add(i);
      for (const u of us) {
        if (u.cells.includes(i)) continue;
        const f = free(u.cells);
        if (f.length && f.every((j) => hit.has(j))) {
          const [r, c] = rc(i);
          return { tech: "blocker", marks: [i], region: u.kind === "region" ? u.k : undefined, text: `A crown at ${at(r, c)} would leave ${unitName(u)} with no free cell, so that cell gets an X.` };
        }
      }
    }
    return null;
  };

  const group = (lo, hi) => {
    const openRegs = [...Array(n).keys()].filter((k) => !hasCrown(g.regs[k]));
    for (let size = lo; size < Math.min(openRegs.length, hi + 1); size++) {
      for (const [kind, idx, lines] of [["row", (i) => Math.floor(i / n), g.rows], ["col", (i) => i % n, g.cols]]) {
        // regions → lines
        for (const ks of combos(openRegs, size)) {
          const ls = new Set();
          for (const k of ks) for (const i of free(g.regs[k])) ls.add(idx(i));
          if (ls.size !== size) continue;
          const kset = new Set(ks);
          const marks = [];
          for (const L of ls) for (const i of free(lines[L])) if (!kset.has(g.reg[i])) marks.push(i);
          if (!marks.length) continue;
          const lnames = [...ls].sort((a, b) => a - b).map((x) => x + 1);
          const word = kind === "row" ? "rows" : "columns";
          return {
            tech: size === 2 ? "pair" : "group", marks, regions: ks,
            text: `The ${list(ks.map(name))} regions only fit in ${word} ${list(lnames.map(String))}, so those ${size} crowns fill these ${word} and every other cell in them is out.`,
          };
        }
        // lines → regions
        const openLines = [...Array(n).keys()].filter((L) => !hasCrown(lines[L]));
        for (const Ls of combos(openLines, size)) {
          const ks = new Set();
          for (const L of Ls) for (const i of free(lines[L])) ks.add(g.reg[i]);
          if (ks.size !== size) continue;
          const lset = new Set(Ls);
          const marks = [];
          for (const k of ks) for (const i of free(g.regs[k])) if (!lset.has(idx(i))) marks.push(i);
          if (!marks.length) continue;
          const word = kind === "row" ? "Rows" : "Columns";
          const knames = [...ks].sort((a, b) => a - b).map(name);
          return {
            tech: size === 2 ? "line-pair" : "line-group", marks, regions: [...ks],
            text: `${word} ${list(Ls.map((x) => String(x + 1)))} only have free cells in the ${list(knames)} regions, so those crowns are used up there and the rest of those regions is out.`,
          };
        }
      }
    }
    return null;
  };

  // Put a crown on a free cell, follow only the simplest deductions; if some row, column or region ends up with
  // no place for its crown, that cell can't hold a crown.
  const chain = () => {
    for (let i = 0; i < n * n; i++) {
      if (s[i] !== FREE) continue;
      const t = s.slice();
      const put = (j) => { t[j] = CROWN; for (const a of g.attack[j]) if (t[a] === FREE) t[a] = X; };
      put(i);
      let bad = false, moves = 0;
      for (;;) {
        if (broken(t)) { bad = true; break; }
        let progressed = false;
        for (const cells of [...g.regs, ...g.rows, ...g.cols]) {
          if (cells.some((j) => t[j] === CROWN)) continue;
          const f = cells.filter((j) => t[j] === FREE);
          if (f.length === 1) { put(f[0]); moves++; progressed = true; break; }
        }
        if (!progressed || moves > 6) break;
      }
      if (bad) {
        const [r, c] = rc(i);
        return { tech: "chain", marks: [i], text: `If the crown were at ${at(r, c)}, ${moves ? `${moves} forced crown${moves > 1 ? "s" : ""} later ` : ""}some row, column or region would have no room left, so that cell gets an X.` };
      }
    }
    return null;
  };

  const tiers = [[single, regionLine], [blocker, () => group(2, 2)], [() => group(3, n), chain]];
  for (;;) {
    if (s.filter((v) => v === CROWN).length === n) break;
    let step = null;
    for (let lv = 0; lv < Math.min(maxLevel, tiers.length) && !step; lv++) {
      for (const f of tiers[lv]) { step = f(); if (step) break; }
    }
    if (!step) break;
    step.level = TECHNIQUES[step.tech].level;
    if (step.crown !== undefined) crown(step.crown);
    else for (const i of step.marks) s[i] = X;
    steps.push(step);
    if (broken(s)) break;
  }
  const sol = [];
  for (let r = 0; r < n; r++) sol.push(g.rows[r].findIndex((i) => s[i] === CROWN));
  const solved = sol.every((c) => c >= 0) && s.filter((v) => v === CROWN).length === n;
  return { solved, steps, solution: sol, level: steps.reduce((m, x) => Math.max(m, x.level), 0) };
}
