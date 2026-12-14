#!/usr/bin/env node
// Offline Crowns generator. Writes crowns-levels.json (30 levels each for easy, medium, hard) next to index.html.
//
//   node tools/crowns-gen.mjs              same seed → same file every time
//   node tools/crowns-gen.mjs --seed 5     a different set
//
// How each level is made:
//   1. Place N crowns at random (one per row and column, never touching).
//   2. Grow one coloured region around each crown.
//   3. While the exact solver (stops at 2) finds a second solution, move one cell of that second solution into a
//      neighbouring region, which breaks it.
//   4. Rate with the human-style solver (no guessing). Keep the level only if its hardest step is exactly the
//      target: easy = last free cell and "region inside one line" squeezes only, medium = blocking cells and region
//      pairs, hard = groups of 3+ regions or dead-end chains.
//   5. Record the solver's steps (used for hints) and 2–3 "what made this puzzle special" sentences.
//
// Then copy into the iOS app:  cp crowns-levels.json ../Rollpaint/Rollpaint/Resources/

import { REGION_NAMES, TECHNIQUES, countSolutions, geometry, humanSolve } from "./crowns-lib.mjs";
import { makeCrowns } from "./crowns-gen-core.mjs";
import { makeRng } from "./sudoku-lib.mjs";
import { LEVEL_DIFFICULTIES, PER_LEVEL_DIFFICULTY, TARGET_LEVEL, cliArgs, hardest, plural, score, summarize, techniqueCounts, writeLevels } from "./puzzle-common.mjs";

const { seed, out } = cliArgs(20261213, "crowns-levels.json");
const SIZES = { easy: [6, 7], medium: [8], hard: [9, 10] };

function highlights(n, regions, steps) {
  const g = geometry(n, regions);
  const sizes = g.regs.map((c) => c.length);
  const lines = [];
  const first = steps[0];
  const reg = first.region ?? (first.crown !== undefined ? g.reg[first.crown] : undefined);
  if (first.tech === "region-single" && sizes[reg] <= 3) {
    lines.push(`The tiny ${sizes[reg]}-cell ${REGION_NAMES[reg]} region was the key: it forced the first crown and everything followed from there.`);
  } else if (first.tech === "region-single" || first.tech === "row-single" || first.tech === "col-single") {
    lines.push(`It opened with a lone free cell: ${first.text.charAt(0).toLowerCase() + first.text.slice(1)}`);
  } else if (first.tech === "region-line" || first.tech === "line-region") {
    const line = (first.text.match(/(row|column) \d+/i) || ["one line"])[0].toLowerCase();
    lines.push(sizes[reg] <= 3
      ? `The tiny ${sizes[reg]}-cell ${REGION_NAMES[reg]} region was the key: it sits entirely in ${line}, which settled that line and opened the whole puzzle.`
      : `The ${REGION_NAMES[reg]} region was squeezed into ${line}, and spotting that squeeze was the way in.`);
  } else {
    lines.push(`There was no free crown to start with: the first step was a ${TECHNIQUES[first.tech].name.toLowerCase()}.`);
  }
  const h = hardest(steps, TECHNIQUES);
  if (h.step.level >= 2) {
    const also = h.same > 1 ? ` ${plural(h.same, "step")} in total needed that trick.` : " It was the only step that needed it.";
    lines.push(`The hardest moment was step ${h.index + 1} of ${steps.length}, a ${h.name.toLowerCase()}.${also}`);
  } else {
    const squeezes = steps.filter((s) => s.marks).length;
    lines.push(squeezes
      ? `It took ${plural(steps.length, "step")}, and only ${plural(squeezes, "of them was a squeeze", "of them were squeezes")} where a region and a line share all their free cells.`
      : `Every one of the ${steps.length} steps was a last-cell find: the crowns fell one after another.`);
  }
  const min = Math.min(...sizes), max = Math.max(...sizes);
  const big = sizes.indexOf(max), small = sizes.indexOf(min);
  lines.push(`Region sizes ran from ${min} cells (${REGION_NAMES[small]}) to ${max} cells (${REGION_NAMES[big]}), all ${n * n} cells in ${n} regions.`);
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
    const n = SIZES[d][tries++ % SIZES[d].length];
    const p = makeCrowns(n, rng, 1);
    if (!p || seen.has(p.regions)) continue;
    const h = humanSolve(n, p.regions, 3);
    if (!h.solved || h.level !== target) continue;
    if (countSolutions(n, p.regions, 2).count !== 1) throw new Error("not unique");
    if (h.solution.join() !== p.solution.join()) throw new Error("solver disagrees");
    seen.add(p.regions);
    found.push({
      id: "", game: "crowns", difficulty: d, size: n, regions: p.regions, solution: p.solution,
      level: h.level, score: score(h.steps, n * 2),
      techniques: techniqueCounts(h.steps),
      highlights: highlights(n, p.regions, h.steps),
      steps: h.steps.map((s) => (s.crown !== undefined ? { tech: s.tech, crown: s.crown, text: s.text } : { tech: s.tech, marks: s.marks, text: s.text })),
    });
  }
  found.sort((a, b) => a.score - b.score || a.size - b.size);
  found.forEach((l, i) => { l.id = `crowns-${d}-${String(i + 1).padStart(2, "0")}`; });
  levels.push(...found);
  console.log(`${d}: ${found.length} from ${tries} tries, sizes ${[...new Set(found.map((l) => l.size))].join("/")}`);
}
writeLevels(out, "crowns", seed, "Generated by tools/crowns-gen.mjs. Every level has exactly one solution. Do not edit by hand.", levels);
summarize(levels);
console.log(`wrote ${out} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
