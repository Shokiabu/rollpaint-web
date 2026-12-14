#!/usr/bin/env node
// Offline Path generator. Writes path-levels.json (30 levels each for easy, medium, hard) next to index.html.
//
//   node tools/path-gen.mjs              same seed → same file every time
//   node tools/path-gen.mjs --seed 5     a different set
//
// How each level is made:
//   1. Make a random path through every cell (backbite moves on a snake path).
//   2. Start with a number on every cell of it and a wall between every pair of neighbours the path doesn't link.
//      Remove numbers and walls (easy: walls first, hard: numbers first) in random order. A removal is kept only if
//      the puzzle still has exactly one solution (exact solver, stops at 2) AND the human-style solver can still
//      finish it with techniques no harder than the target. Numbers are renumbered 1..K in path order.
//   3. Rate by the hardest technique needed: easy = cells with only two open sides and number order;
//      medium = short look-aheads (dead ends) and areas with a single way in; hard = longer look-aheads.
//   4. Record the solver's steps (used for hints) and 2–3 "what made this puzzle special" sentences.
//
// Then copy into the iOS app:  cp path-levels.json ../Rollpaint/Rollpaint/Resources/

import { TECHNIQUES, area, cellName, countSolutions, humanSolve, makeGrid, randomPath } from "./path-lib.mjs";
import { makeRng, shuffle } from "./sudoku-lib.mjs";
import { LEVEL_DIFFICULTIES, PER_LEVEL_DIFFICULTY, TARGET_LEVEL, cliArgs, hardest, plural, score, summarize, techniqueCounts, writeLevels } from "./puzzle-common.mjs";

const { seed, out } = cliArgs(20261213, "path-levels.json");
const SETUP = {
  easy: { n: 6, first: "walls", minDots: 7, minWalls: 1 },
  medium: { n: 7, first: "mixed", minDots: 5, minWalls: 2 },
  hard: { n: 8, first: "dots", minDots: 3, minWalls: 8 },
};

const key = (a, b) => (a < b ? a * 1000 + b : b * 1000 + a);

function dig(n, path, maxLevel, cfg, rng) {
  const N = n * n;
  const linked = new Set();
  for (let i = 1; i < N; i++) linked.add(key(path[i - 1], path[i]));
  let walls = [];
  for (let i = 0; i < N; i++) {
    const r = Math.floor(i / n), c = i % n;
    for (const j of [c < n - 1 ? i + 1 : -1, r < n - 1 ? i + n : -1]) if (j >= 0 && !linked.has(key(i, j))) walls.push([i, j]);
  }
  let dotSet = new Set(path);
  const W = shuffle(walls.map((w) => ["w", w]), rng), D = shuffle(path.slice(1, -1).map((c) => ["d", c]), rng);
  const pool = cfg.first === "walls" ? W.concat(D) : cfg.first === "dots" ? D.concat(W) : shuffle(W.concat(D), rng);
  const dotsOf = (s) => path.filter((c) => s.has(c));
  for (const [kind, x] of pool) {
    if (kind === "w" && walls.length <= cfg.minWalls) continue;
    if (kind === "d" && dotSet.size <= cfg.minDots) continue;
    let w2 = walls, d2 = dotSet;
    if (kind === "w") w2 = walls.filter((w) => w !== x);
    else { d2 = new Set(dotSet); d2.delete(x); }
    const dots = dotsOf(d2);
    if (countSolutions(n, w2, dots, 2).count === 1 && humanSolve(n, w2, dots, maxLevel).solved) { walls = w2; dotSet = d2; }
  }
  walls.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { walls, dots: dotsOf(dotSet) };
}

function pathStats(n, path) {
  let turns = 0, run = 1, longest = 1;
  for (let i = 2; i < path.length; i++) {
    if (path[i] - path[i - 1] !== path[i - 1] - path[i - 2]) { turns++; run = 1; } else run++;
    longest = Math.max(longest, run + 1);
  }
  return { turns, longest };
}

function highlights(n, walls, dots, path, steps) {
  const lines = [];
  const T = steps.length;
  const G = makeGrid(n, walls);
  const wallTouches = (cells) => {
    const set = new Set(cells);
    return walls.some(([a, b]) => set.has(a) || set.has(b));
  };
  const br = steps.findIndex((s) => s.tech === "bridge");
  const h = hardest(steps, TECHNIQUES);
  const label = (c) => { const k = dots.indexOf(c); return k >= 0 ? `dot ${k + 1}` : cellName(n, c); };
  if (br >= 0) {
    const s = steps[br];
    const [a, b] = G.edges[s.on[0]];
    // which side is the small area: the cell that comes later on the path enters it
    const ia = path.indexOf(a), ib = path.indexOf(b);
    const [from, into] = ia < ib ? [a, b] : [b, a];
    const where = (s.text.match(/The (.+?) \(/) || [, "far area"])[1];
    const into2 = path.slice(path.indexOf(into));
    const cut = into2.length * 2 <= path.length;
    lines.push(`${wallTouches([into]) ? "The walls left" : "There was"} only one way into the ${where}${cut ? "" : " from the rest of the grid"}, so the path had to go from ${label(from)} to ${label(into)}.`);
  } else if (h.step.tech === "dead-end" && h.step.trap >= 0) {
    const t = h.step.trap;
    const [a, b] = h.step.cells;
    const walled = wallTouches([t]) ? "walls around it" : "the edge of the grid";
    lines.push(`Watch the ${area(n, [t])}: ${walled} made ${label(t)} a trap, so the path ${h.step.on ? "had to take" : "could not take"} the step between ${label(a)} and ${label(b)} (step ${h.index + 1} of ${T}).`);
  } else if (h.step.level >= 2) {
    lines.push(`The key moment was step ${h.index + 1} of ${T}, a ${h.name.toLowerCase()}: ${h.step.text.charAt(0).toLowerCase() + h.step.text.slice(1)}`);
  } else {
    const first = steps[0];
    lines.push(`It opened with a forced move: ${first.text.charAt(0).toLowerCase() + first.text.slice(1)}`);
  }
  if (h.step.level >= 2) {
    lines.push(h.same > 1 ? `${h.same} of the ${T} steps needed a ${h.name.toLowerCase()}, the hardest trick in this puzzle.` : `Only one step needed a ${h.name.toLowerCase()}; the other ${T - 1} were simpler.`);
  } else {
    const c = techniqueCounts(steps);
    lines.push(`All ${T} steps were direct: ${plural(c.forced || 0, "cell")} with only two open sides${c.order ? ` and ${plural(c.order, "number-order check")}` : ""}.`);
  }
  const { turns, longest } = pathStats(n, path);
  lines.push(`The finished path is ${n * n} cells long with ${turns} turns; its longest straight run is ${longest} cells, past ${plural(dots.length, "number")} and ${plural(walls.length, "wall")}.`);
  return lines;
}

const rng = makeRng(seed);
const levels = [];
const seen = new Set();
const t0 = Date.now();
for (const d of LEVEL_DIFFICULTIES) {
  const cfg = SETUP[d], n = cfg.n, target = TARGET_LEVEL[d];
  const found = [];
  let tries = 0;
  while (found.length < PER_LEVEL_DIFFICULTY) {
    tries++;
    const path = randomPath(n, rng);
    const p = dig(n, path, target, { ...cfg, minDots: cfg.minDots + Math.floor(rng() * 3), minWalls: cfg.minWalls + Math.floor(rng() * 3) }, rng);
    const k = JSON.stringify(p);
    if (seen.has(k)) continue;
    const h = humanSolve(n, p.walls, p.dots, 3);
    if (!h.solved || h.level !== target) continue;
    const exact = countSolutions(n, p.walls, p.dots, 2);
    if (exact.count !== 1 || exact.solution.join() !== path.join() || h.path.join() !== path.join()) throw new Error("not unique");
    seen.add(k);
    // hint steps: only the ones that add links to the path (in solving order)
    const hintSteps = h.steps.filter((s) => s.on).map((s) => {
      const o = { tech: s.tech, links: s.on.map((e) => h.edges[e]), text: s.text };
      if (s.why) o.why = s.why;
      return o;
    });
    found.push({
      id: "", game: "path", difficulty: d, size: n, dots: p.dots, walls: p.walls, solution: path,
      level: h.level, score: score(h.steps, -p.dots.length / 2),
      techniques: techniqueCounts(h.steps),
      highlights: highlights(n, p.walls, p.dots, path, h.steps),
      steps: hintSteps,
    });
  }
  found.sort((a, b) => a.score - b.score);
  found.forEach((l, i) => { l.id = `path-${d}-${String(i + 1).padStart(2, "0")}`; l.score = Math.round(l.score * 10) / 10; });
  levels.push(...found);
  console.log(`${d}: ${found.length} from ${tries} tries, ${n}x${n}, dots ${Math.min(...found.map((l) => l.dots.length))}–${Math.max(...found.map((l) => l.dots.length))}, walls ${Math.min(...found.map((l) => l.walls.length))}–${Math.max(...found.map((l) => l.walls.length))}`);
}
writeLevels(out, "path", seed, "Generated by tools/path-gen.mjs. Every level has exactly one solution. Do not edit by hand.", levels);
summarize(levels);
console.log(`wrote ${out} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
