// Crowns level maker: random crowns → grow regions around them → reshape until exactly one solution.
import { geometry, solutions } from "./crowns-lib.mjs";
import { shuffle } from "./sudoku-lib.mjs";

function randomCrowns(n, rng) {
  const col = [];
  const used = new Array(n).fill(false);
  const go = (r) => {
    if (r === n) return true;
    for (const c of shuffle([...Array(n).keys()], rng)) {
      if (used[c] || (r > 0 && Math.abs(col[r - 1] - c) <= 1)) continue;
      used[c] = true; col[r] = c;
      if (go(r + 1)) return true;
      used[c] = false;
    }
    return false;
  };
  go(0);
  return col;
}

const orth = (n, i) => {
  const r = Math.floor(i / n), c = i % n, out = [];
  if (r > 0) out.push(i - n);
  if (r < n - 1) out.push(i + n);
  if (c > 0) out.push(i - 1);
  if (c < n - 1) out.push(i + 1);
  return out;
};

// Grow one region per crown. `bias` > 1 makes some regions greedy (bigger spread of sizes).
function growRegions(n, crowns, rng, bias) {
  const reg = new Array(n * n).fill(-1);
  const weight = [];
  crowns.forEach((c, r) => { reg[r * n + c] = r; weight.push(Math.pow(rng(), bias) + 0.02); });
  let left = n * n - n;
  while (left > 0) {
    // pick a region by weight, then a random free neighbour of it
    let total = 0;
    for (const w of weight) total += w;
    let x = rng() * total, k = 0;
    while (x > weight[k]) { x -= weight[k]; k++; }
    const options = [];
    for (let i = 0; i < n * n; i++) if (reg[i] === k) for (const j of orth(n, i)) if (reg[j] === -1) options.push(j);
    if (!options.length) { weight[k] = 0; if (weight.every((w) => w === 0)) break; continue; }
    reg[options[Math.floor(rng() * options.length)]] = k;
    left--;
  }
  return reg;
}

function connected(n, reg, k, without) {
  const cells = [];
  for (let i = 0; i < n * n; i++) if (reg[i] === k && i !== without) cells.push(i);
  if (!cells.length) return false;
  const seen = new Set([cells[0]]), q = [cells[0]];
  while (q.length) {
    const i = q.pop();
    for (const j of orth(n, i)) if (j !== without && reg[j] === k && !seen.has(j)) { seen.add(j); q.push(j); }
  }
  return seen.size === cells.length;
}

// Returns { regions, solution } with exactly one solution, or null.
export function makeCrowns(n, rng, bias = 1.5, maxSize = 2.6) {
  const crowns = randomCrowns(n, rng);
  const reg = growRegions(n, crowns, rng, bias);
  const isCrown = new Set(crowns.map((c, r) => r * n + c));
  for (let tries = 0; tries < 60; tries++) {
    const sols = solutions(n, reg, 2);
    if (sols.length === 1) {
      const sizes = new Array(n).fill(0);
      for (const k of reg) sizes[k]++;
      if (Math.min(...sizes) < 2 || Math.max(...sizes) > maxSize * n) return null;
      return { regions: reg.join(""), solution: sols[0] };
    }
    const alt = sols.find((s) => s.some((c, r) => c !== crowns[r]));
    // move one of the alternative's crown cells into a neighbouring region: the alternative then has two crowns there
    const cand = shuffle(alt.map((c, r) => r * n + c).filter((i) => !isCrown.has(i)), rng);
    let moved = false;
    for (const i of cand) {
      const from = reg[i];
      const targets = shuffle([...new Set(orth(n, i).map((j) => reg[j]))].filter((k) => k !== from), rng);
      if (!targets.length || !connected(n, reg, from, i)) continue;
      if (reg.filter((k) => k === from).length <= 2) continue;
      reg[i] = targets[0];
      moved = true;
      break;
    }
    if (!moved) return null;
  }
  return null;
}

export { geometry };
