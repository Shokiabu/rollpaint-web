#!/usr/bin/env node
// Offline Sun & Moon generator. Writes sunmoon-levels.json (30 levels each for easy, medium, hard) next to index.html.
//
//   node tools/sunmoon-gen.mjs              same seed → same file every time
//   node tools/sunmoon-gen.mjs --seed 5     a different set
//
// How each level is made:
//   1. Fill a random valid 6x6 grid (3 suns + 3 moons per line, never three in a row).
//   2. Start with every cell given and a sign between every pair of neighbours. Remove clues (cells and signs) in
//      random order. A removal is kept only if the puzzle still has exactly one solution (exact solver, stops at 2)
//      AND the human-style solver can still finish it with techniques no harder than the target.
//      Easy stops early so it keeps many givens and signs.
//   3. Rate by the hardest technique needed: easy = pairs, gaps, signs and full lines; medium = sign counting and
//      finishing short lines; hard = checking every way to finish a long line, or a short chain.
//   4. Record the solver's steps (used for hints) and 2–3 "what made this puzzle special" sentences.
//
// Then copy into the iOS app:  cp sunmoon-levels.json ../Rollpaint/Rollpaint/Resources/

import { N, TECHNIQUES, countSolutions, humanSolve, randomSolution } from "./sunmoon-lib.mjs";
import { makeRng, shuffle } from "./sudoku-lib.mjs";
import { LEVEL_DIFFICULTIES, PER_LEVEL_DIFFICULTY, TARGET_LEVEL, cliArgs, hardest, plural, score, summarize, techniqueCounts, writeLevels } from "./puzzle-common.mjs";

const { seed, out } = cliArgs(20261213, "sunmoon-levels.json");
// Stop removing givens / signs at these counts, so easier levels also look easier.
const MIN_GIVENS = { easy: 9, medium: 5, hard: 0 };
const MIN_SIGNS = { easy: 7, medium: 4, hard: 0 };

function dig(sol, maxLevel, minGivens, minSigns, rng) {
  const giv = sol.slice();
  let signs = [];
  for (let i = 0; i < N * N; i++) {
    if (i % N < N - 1) signs.push([i, i + 1, sol[i] === sol[i + 1] ? "=" : "x"]);
    if (i + N < N * N) signs.push([i, i + N, sol[i] === sol[i + N] ? "=" : "x"]);
  }
  const pool = shuffle([...Array(N * N).keys()].map((i) => ["g", i]).concat(signs.map((s) => ["s", s])), rng);
  let givens = N * N;
  for (const [kind, x] of pool) {
    if (kind === "g" && givens <= minGivens) continue;
    if (kind === "s" && signs.length <= minSigns) continue;
    let g2 = giv, s2 = signs;
    if (kind === "g") { g2 = giv.slice(); g2[x] = 0; } else s2 = signs.filter((s) => s !== x);
    if (countSolutions(g2, s2, 2).count === 1 && humanSolve(g2, s2, maxLevel).solved) {
      if (kind === "g") { giv[x] = 0; givens--; } else signs = s2;
    }
  }
  signs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { givens: giv.join(""), signs };
}

const lineOf = (text) => (text.match(/(row|column) \d/i) || [""])[0].toLowerCase();

function highlights(givens, signs, steps) {
  const lines = [];
  const T = steps.length;
  const h = hardest(steps, TECHNIQUES);
  const hs = h.step;
  if (hs.signs && hs.signs.length && hs.level >= 2) {
    const used = hs.signs.map((k) => signs[k][2]);
    const eq = used.filter((t) => t === "=").length, x = used.length - eq;
    const what = [eq ? `${eq === 1 ? "the" : eq === 2 ? "the two" : `the ${eq}`} '=' sign${eq > 1 ? "s" : ""}` : "", x ? `${x === 1 ? "the" : x === 2 ? "the two" : `the ${x}`} 'x' sign${x > 1 ? "s" : ""}` : ""].filter(Boolean).join(" and ");
    const line = lineOf(hs.text);
    const [cell, v] = hs.place[0];
    const where = `row ${Math.floor(cell / N) + 1}, column ${(cell % N) + 1}`;
    lines.push(`${what.charAt(0).toUpperCase() + what.slice(1)} in ${line || "the grid"} ${used.length > 1 ? "were" : "was"} the trick: with the sun and moon counts, ${used.length > 1 ? "they" : "it"} fixed ${where} as a ${v === 1 ? "sun" : "moon"} (step ${h.index + 1} of ${T}).`);
  } else if (hs.level >= 2) {
    const line = lineOf(hs.text);
    const [cell] = hs.place[0];
    const where = hs.tech === "chain" ? ` starting at row ${Math.floor(cell / N) + 1}, column ${(cell % N) + 1}` : line ? ` in ${line}` : "";
    lines.push(`The key moment was step ${h.index + 1} of ${T}: a ${h.name.toLowerCase()}${where}.`);
  } else {
    const first = steps[0];
    lines.push(`It opened with a ${TECHNIQUES[first.tech].name.toLowerCase()}: ${first.text.charAt(0).toLowerCase() + first.text.slice(1)}`);
  }
  if (hs.level >= 2) {
    lines.push(h.same > 1 ? `${h.same} of the ${T} steps needed a ${h.name.toLowerCase()}, the hardest trick in this puzzle.` : `Only that one step needed a ${h.name.toLowerCase()}; the other ${T - 1} were simpler.`);
  } else {
    const c = techniqueCounts(steps);
    const parts = ["pair", "gap", "sign", "full"].filter((k) => c[k]).map((k) => plural(c[k], TECHNIQUES[k].name.toLowerCase()));
    lines.push(`All ${T} steps were simple ones: ${parts.join(", ")}.`);
  }
  const given = [...givens].filter((v) => v !== "0").length;
  const eq = signs.filter((s) => s[2] === "=").length;
  const signSteps = steps.filter((s) => s.tech === "sign" || (s.signs && s.signs.length && s.tech === "sign-count")).length;
  lines.push(signSteps * 3 >= T
    ? `Signs did the heavy lifting: ${signSteps} of the ${T} steps came straight from a sign.`
    : `It starts with ${given <= 5 ? "just " : ""}${plural(given, "given cell")} and ${plural(signs.length, "sign")} (${eq} '=' and ${signs.length - eq} 'x').`);
  return lines;
}

const rng = makeRng(seed);
const levels = [];
const seen = new Set();
const t0 = Date.now();
for (const d of LEVEL_DIFFICULTIES) {
  const target = TARGET_LEVEL[d];
  const found = [];
  let tries = 0;
  while (found.length < PER_LEVEL_DIFFICULTY) {
    tries++;
    const sol = randomSolution(rng);
    const p = dig(sol, target, MIN_GIVENS[d] + Math.floor(rng() * 3), MIN_SIGNS[d] + Math.floor(rng() * 3), rng);
    const key = p.givens + JSON.stringify(p.signs);
    if (seen.has(key)) continue;
    const h = humanSolve(p.givens, p.signs, 3);
    if (!h.solved || h.level !== target) continue;
    const exact = countSolutions(p.givens, p.signs, 2);
    if (exact.count !== 1 || exact.solution.join("") !== sol.join("") || h.grid.join("") !== sol.join("")) throw new Error("not unique");
    seen.add(key);
    found.push({
      id: "", game: "sunmoon", difficulty: d, size: N, givens: p.givens, signs: p.signs, solution: sol.join(""),
      level: h.level, score: score(h.steps, -[...p.givens].filter((v) => v !== "0").length / 4),
      techniques: techniqueCounts(h.steps),
      highlights: highlights(p.givens, p.signs, h.steps),
      steps: h.steps.map((s) => ({ tech: s.tech, place: s.place, text: s.text })),
    });
  }
  found.sort((a, b) => a.score - b.score);
  found.forEach((l, i) => { l.id = `sunmoon-${d}-${String(i + 1).padStart(2, "0")}`; l.score = Math.round(l.score * 10) / 10; });
  levels.push(...found);
  console.log(`${d}: ${found.length} from ${tries} tries, givens ${Math.min(...found.map((l) => [...l.givens].filter((v) => v !== "0").length))}–${Math.max(...found.map((l) => [...l.givens].filter((v) => v !== "0").length))}, signs ${Math.min(...found.map((l) => l.signs.length))}–${Math.max(...found.map((l) => l.signs.length))}`);
}
writeLevels(out, "sunmoon", seed, "Generated by tools/sunmoon-gen.mjs. Every level has exactly one solution. Do not edit by hand.", levels);
summarize(levels);
console.log(`wrote ${out} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
