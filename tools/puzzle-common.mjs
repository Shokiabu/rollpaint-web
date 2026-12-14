// Shared helpers for the Crowns, Sun & Moon and Path generators.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const LEVEL_DIFFICULTIES = ["easy", "medium", "hard"];
export const PER_LEVEL_DIFFICULTY = 30;
export const TARGET_LEVEL = { easy: 1, medium: 2, hard: 3 };
export const STEP_WEIGHT = { 1: 1, 2: 4, 3: 12 };

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export function cliArgs(defaultSeed, defaultFile) {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
  return { seed: Number(arg("--seed", defaultSeed)), out: arg("--out", join(ROOT, defaultFile)) };
}

export function techniqueCounts(steps) {
  const out = {};
  for (const s of steps) out[s.tech] = (out[s.tech] || 0) + 1;
  return out;
}

export function score(steps, extra = 0) {
  return steps.reduce((sum, s) => sum + STEP_WEIGHT[s.level], 0) + extra;
}

// The hardest step (first step that needs the highest level) and how many steps share its technique.
export function hardest(steps, techniques) {
  let best = 0;
  steps.forEach((s, i) => { if (s.level > steps[best].level) best = i; });
  const s = steps[best];
  const same = steps.filter((x) => x.tech === s.tech).length;
  return { index: best, step: s, name: techniques[s.tech].name, same };
}

export const plural = (n, word, many = word + "s") => `${n} ${n === 1 ? word : many}`;

export function writeLevels(out, game, seed, note, levels) {
  const json = JSON.stringify({ version: 1, game, seed, note, levels }, null, 0)
    .replace(/\{"id"/g, '\n{"id"');
  writeFileSync(out, json + "\n");
}

export function summarize(levels) {
  for (const d of LEVEL_DIFFICULTIES) {
    const ls = levels.filter((l) => l.difficulty === d);
    const t = {};
    for (const l of ls) for (const k of Object.keys(l.techniques)) t[k] = (t[k] || 0) + 1;
    console.log(`  ${d}: ${ls.length} levels; techniques (levels using them): ${JSON.stringify(t)}`);
  }
}
