// Checks every Crowns, Sun & Moon, Path and Nonogram level:
//   exactly one solution (exact solver stops at 2) and it is the stored one; the stored solution obeys every rule;
//   the human-style solver finishes it, its rating equals the difficulty (Nonogram: the size sets the difficulty,
//   any rating up to 3), and it reproduces the stored steps;
//   highlights exist; ids are right and sorted; the iOS copies are byte-identical.
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import * as C from "../tools/crowns-lib.mjs";
import * as S from "../tools/sunmoon-lib.mjs";
import * as P from "../tools/path-lib.mjs";
import * as N from "../tools/nonogram-lib.mjs";
import { LEVEL_DIFFICULTIES, PER_LEVEL_DIFFICULTY, ROOT, TARGET_LEVEL } from "../tools/puzzle-common.mjs";

const GAMES = {
  crowns: {
    file: "crowns-levels.json",
    sizes: { easy: [6, 7], medium: [8], hard: [9, 10] },
    check(l) {
      assert.equal(l.regions.length, l.size * l.size);
      assert.match(l.regions, new RegExp(`^[0-${l.size - 1}]+$`));
      assert.ok(C.isValidSolution(l.size, l.regions, l.solution), "stored solution breaks a rule");
      const ex = C.countSolutions(l.size, l.regions, 2);
      assert.equal(ex.count, 1, "not exactly one solution");
      assert.deepEqual(ex.solution, l.solution);
      const h = C.humanSolve(l.size, l.regions, 3);
      assert.ok(h.solved);
      assert.deepEqual(h.solution, l.solution);
      return h;
    },
    sameSteps: (h, l) => h.steps.length === l.steps.length && h.steps.every((s, i) => s.text === l.steps[i].text),
  },
  sunmoon: {
    file: "sunmoon-levels.json",
    sizes: { easy: [6], medium: [6], hard: [6] },
    check(l) {
      assert.match(l.givens, /^[012]{36}$/);
      assert.match(l.solution, /^[12]{36}$/);
      for (const [a, b, t] of l.signs) {
        assert.ok(a < b && (b - a === 1 ? a % 6 < 5 : b - a === 6), "sign not between neighbours");
        assert.ok(t === "=" || t === "x");
      }
      assert.ok(S.isValidSolution(l.solution, l.givens, l.signs), "stored solution breaks a rule");
      const ex = S.countSolutions(l.givens, l.signs, 2);
      assert.equal(ex.count, 1, "not exactly one solution");
      assert.equal(ex.solution.join(""), l.solution);
      const h = S.humanSolve(l.givens, l.signs, 3);
      assert.ok(h.solved);
      assert.equal(h.grid.join(""), l.solution);
      return h;
    },
    sameSteps: (h, l) => h.steps.length === l.steps.length && h.steps.every((s, i) => s.text === l.steps[i].text),
  },
  path: {
    file: "path-levels.json",
    sizes: { easy: [6], medium: [7], hard: [8] },
    check(l) {
      const n = l.size;
      for (const [a, b] of l.walls) assert.ok(a < b && (b - a === 1 ? a % n < n - 1 : b - a === n), "wall not between neighbours");
      assert.ok(l.dots.length >= 2);
      assert.ok(P.isValidSolution(n, l.walls, l.dots, l.solution), "stored solution breaks a rule");
      const ex = P.countSolutions(n, l.walls, l.dots, 2);
      assert.equal(ex.count, 1, "not exactly one solution");
      assert.deepEqual(ex.solution, l.solution);
      const h = P.humanSolve(n, l.walls, l.dots, 3);
      assert.ok(h.solved);
      assert.deepEqual(h.path, l.solution);
      // every link of the solution is explained by exactly one hint step
      const links = new Set();
      for (const s of l.steps) for (const [a, b] of s.links) links.add(Math.min(a, b) * 1000 + Math.max(a, b));
      assert.equal(links.size, n * n - 1, "hint steps don't cover the whole path");
      for (let i = 1; i < l.solution.length; i++) {
        const a = l.solution[i - 1], b = l.solution[i];
        assert.ok(links.has(Math.min(a, b) * 1000 + Math.max(a, b)), "a path link has no hint step");
      }
      return h;
    },
    sameSteps: (h, l) => {
      const on = h.steps.filter((s) => s.on);
      return on.length === l.steps.length && on.every((s, i) => s.text === l.steps[i].text);
    },
  },
  nonogram: {
    file: "nonogram-levels.json",
    sizes: { easy: [5], medium: [8], hard: [10] },
    levelOk: (level) => level >= 1 && level <= 3,
    check(l) {
      const n = l.size;
      assert.match(l.solution, new RegExp(`^[01]{${n * n}}$`));
      assert.equal(l.rows.length, n);
      assert.equal(l.cols.length, n);
      assert.ok(typeof l.name === "string" && l.name.length > 1, "picture needs a name");
      assert.ok(N.isValidSolution(n, l.rows, l.cols, l.solution), "stored solution doesn't match the clues");
      const ex = N.countSolutions(n, l.rows, l.cols, 2);
      assert.equal(ex.count, 1, "not exactly one solution");
      assert.equal(ex.solution.join(""), l.solution);
      const h = N.humanSolve(n, l.rows, l.cols, 3);
      assert.ok(h.solved);
      assert.equal(h.grid.join(""), l.solution);
      // every square is decided by exactly one hint step, and the steps agree with the solution
      const seen = new Set();
      for (const s of l.steps) {
        for (const i of s.fill) { assert.equal(l.solution[i], "1", "a hint fills an empty square"); assert.ok(!seen.has(i)); seen.add(i); }
        for (const i of s.cross) { assert.equal(l.solution[i], "0", "a hint crosses a filled square"); assert.ok(!seen.has(i)); seen.add(i); }
      }
      assert.equal(seen.size, n * n, "hint steps don't cover every square");
      return h;
    },
    sameSteps: (h, l) => h.steps.length === l.steps.length && h.steps.every((s, i) => s.text === l.steps[i].text),
  },
};

const BAD_TEXT = /undefined|NaN|null|row 0\b|column 0\b|\$\{/;
let total = 0;
for (const [game, G] of Object.entries(GAMES)) {
  const raw = readFileSync(join(ROOT, G.file), "utf8");
  const data = JSON.parse(raw);
  assert.equal(data.game, game);
  assert.equal(data.levels.length, LEVEL_DIFFICULTIES.length * PER_LEVEL_DIFFICULTY);
  const ids = new Set();
  for (const d of LEVEL_DIFFICULTIES) {
    const ls = data.levels.filter((l) => l.difficulty === d);
    assert.equal(ls.length, PER_LEVEL_DIFFICULTY, `${game} ${d}: wrong count`);
    ls.forEach((l, i) => {
      const where = `${game} ${l.id}`;
      try {
        assert.equal(l.id, `${game}-${d}-${String(i + 1).padStart(2, "0")}`);
        assert.equal(l.game, game);
        assert.ok(!ids.has(l.id));
        ids.add(l.id);
        assert.ok(G.sizes[d].includes(l.size), "wrong size for difficulty");
        if (i > 0) assert.ok(ls[i - 1].score <= l.score, "not sorted easiest → hardest");
        const h = G.check(l);
        if (G.levelOk) assert.ok(G.levelOk(h.level, d), `rated ${h.level}`);
        else assert.equal(h.level, TARGET_LEVEL[d], `rated ${h.level}, expected ${TARGET_LEVEL[d]}`);
        assert.equal(l.level, h.level);
        assert.ok(G.sameSteps(h, l), "stored steps differ from the solver's");
        assert.ok(Array.isArray(l.highlights) && l.highlights.length >= 2 && l.highlights.length <= 3, "need 2–3 highlights");
        for (const t of [...l.highlights, ...l.steps.map((s) => s.text + (s.why || ""))]) {
          assert.ok(t && t.length > 10 && !BAD_TEXT.test(t), `bad text: ${t}`);
        }
        const counts = {};
        for (const s of h.steps) counts[s.tech] = (counts[s.tech] || 0) + 1;
        assert.deepEqual(l.techniques, counts);
      } catch (e) {
        e.message = `${where}: ${e.message}`;
        throw e;
      }
      total++;
    });
  }
  const ios = join(ROOT, "..", "Rollpaint", "Rollpaint", "Resources", G.file);
  if (existsSync(join(ROOT, "..", "Rollpaint"))) {
    assert.ok(existsSync(ios), `${G.file} missing from the iOS app (cp ${G.file} ../Rollpaint/Rollpaint/Resources/)`);
    assert.equal(readFileSync(ios, "utf8"), raw, `${G.file}: iOS copy differs (cp ${G.file} ../Rollpaint/Rollpaint/Resources/)`);
  }
}
console.log(`logic levels OK: ${total} levels (crowns, sun & moon, path, nonogram) — one solution each, ratings match, highlights present`);
