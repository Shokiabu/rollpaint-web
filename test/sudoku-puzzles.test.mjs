// Checks every puzzle in sudoku-puzzles.json:
//   - 50 per difficulty, unique ids and givens
//   - exactly one solution (exact solver, stops at 2) and it equals the stored solution
//   - the stored solution is a valid grid and agrees with every given
//   - the human-style solver needs exactly the stored techniques, and their hardest level is the stored difficulty
//   - the iOS app bundles an identical copy
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { DIFFICULTIES, UNITS, countSolutions, fromString, rate, toString } from "../tools/sudoku-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const raw = readFileSync(join(root, "sudoku-puzzles.json"), "utf8");
const { puzzles } = JSON.parse(raw);
let failures = 0;
const fail = (msg) => { failures++; console.error("FAIL " + msg); };

for (const d of DIFFICULTIES) {
  const n = puzzles.filter((p) => p.difficulty === d).length;
  if (n !== 50) fail(`${d}: ${n} puzzles, expected 50`);
}
if (new Set(puzzles.map((p) => p.id)).size !== puzzles.length) fail("duplicate ids");
if (new Set(puzzles.map((p) => p.givens)).size !== puzzles.length) fail("duplicate puzzles");

for (const p of puzzles) {
  const tag = p.id;
  if (!/^(easy|medium|hard|expert)-\d{3}$/.test(p.id) || !p.id.startsWith(p.difficulty + "-")) fail(`${tag}: bad id`);
  if (!/^[0-9]{81}$/.test(p.givens) || !/^[1-9]{81}$/.test(p.solution)) { fail(`${tag}: bad format`); continue; }
  const givens = fromString(p.givens), solution = fromString(p.solution);

  for (const unit of UNITS) {
    if (new Set(unit.map((i) => solution[i])).size !== 9) { fail(`${tag}: stored solution breaks a row/column/box`); break; }
  }
  if (givens.some((g, i) => g && g !== solution[i])) fail(`${tag}: a given disagrees with the solution`);

  const { count, solution: found } = countSolutions(givens, 2);
  if (count !== 1) fail(`${tag}: ${count} solutions`);
  else if (toString(found) !== p.solution) fail(`${tag}: solver's solution differs from the stored one`);

  const r = rate(givens);
  if (r.difficulty !== p.difficulty) fail(`${tag}: rated ${r.difficulty}, stored ${p.difficulty}`);
  if (JSON.stringify(r.techniques) !== JSON.stringify(p.techniques)) {
    fail(`${tag}: techniques ${JSON.stringify(r.techniques)} ≠ stored ${JSON.stringify(p.techniques)}`);
  }
  if (r.level && toString(r.grid) !== p.solution) fail(`${tag}: human solver reached a different grid`);
}

const iosCopy = join(root, "..", "Rollpaint", "Rollpaint", "Resources", "sudoku-puzzles.json");
if (existsSync(iosCopy)) {
  if (readFileSync(iosCopy, "utf8") !== raw) fail("the iOS copy of sudoku-puzzles.json differs (copy it again)");
} else {
  console.log("note: iOS project not found next to this one, skipped the copy check");
}

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log(`ok: ${puzzles.length} sudoku puzzles have one solution, match their stored solution and rating`);
