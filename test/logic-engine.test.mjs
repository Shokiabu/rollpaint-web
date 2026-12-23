// Game rules for Crowns, Sun & Moon, Path and Nonogram (js/logic/games.js): moves, conflicts, mistakes, undo/restart,
// win detection, hints (wrong cell first, then the next logical step) and saved stats.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CrownsGame, SunMoonGame, PathGame, NonogramGame, lineFits, blocksOf, makeGame, recordWin, mergeStats, emptyStats, averageTime, solvedCount,
  summaryLines, rankEntries, formatTime, betterRun,
} from "../js/logic/games.js";
import { ROOT } from "../tools/puzzle-common.mjs";

const load = (f) => JSON.parse(readFileSync(join(ROOT, f), "utf8")).levels;
const crowns = load("crowns-levels.json"), sunmoon = load("sunmoon-levels.json"), paths = load("path-levels.json");
const nonograms = load("nonogram-levels.json");
let count = 0;
const test = (name, fn) => { fn(); count++; };

test("hints alone solve every level, and every hint explains itself", () => {
  for (const level of [...crowns, ...sunmoon, ...paths, ...nonograms]) {
    const g = makeGame(level);
    let guard = 0;
    while (!g.isWon) {
      const h = g.hint();
      assert.ok(h, `${level.id}: no hint before the win`);
      assert.equal(h.kind, "step", `${level.id}: hint found a mistake on a clean board`);
      assert.ok(h.text && h.text.length > 10, `${level.id}: hint without text`);
      assert.ok(++guard < 200, `${level.id}: hints never finish`);
    }
    assert.equal(g.mistakes, 0, `${level.id}: hints made a mistake`);
    assert.equal(g.hint(), null);
  }
});

test("crowns: tap cycle, conflicts, mistakes, drag marks, undo, restart", () => {
  const level = crowns[0];
  const g = new CrownsGame(level);
  const n = g.n;
  assert.equal(g.started, false);
  assert.equal(g.tick(), false, "timer waits for the first move");
  assert.equal(g.tap(0), 1);
  assert.equal(g.started, true);
  assert.equal(g.tap(0), 2);
  assert.equal(g.tap(0), 0);
  // two crowns in the same row: both red, one mistake
  g.tap(0); g.tap(0);
  g.tap(2); g.tap(2);
  assert.deepEqual([...g.conflicts()].sort(), [0, 2]);
  assert.equal(g.mistakes, 1);
  // touching diagonally
  const h = new CrownsGame(level);
  h.set(0, 2); h.set(n + 1, 2);
  assert.ok(h.conflicts().has(n + 1));
  // drag marks only empty cells, one undo removes them all
  const d = new CrownsGame(level);
  d.set(1, 2);
  d.beginDrag();
  for (const i of [0, 1, 2, 3]) d.mark(i);
  assert.deepEqual(d.cells.slice(0, 4), [1, 2, 1, 1]);
  d.undo();
  assert.deepEqual(d.cells.slice(0, 4), [0, 2, 0, 0]);
  // restart keeps the timer and can be undone
  d.tick(5);
  d.restart();
  assert.equal(d.seconds, 5);
  assert.ok(d.cells.every((v) => v === 0));
  d.undo();
  assert.equal(d.cells[1], 2);
});

test("crowns: win only with the right crowns; wrong-cell hint first; save round-trip", () => {
  const level = crowns[40];
  const g = new CrownsGame(level);
  const wrongCell = [...Array(g.n * g.n).keys()].find((i) => !g.solutionCells.has(i));
  g.set(wrongCell, 2);
  const h = g.hint();
  assert.equal(h.kind, "wrong");
  assert.deepEqual(h.cells, [wrongCell]);
  assert.equal(g.cells[wrongCell], 2, "pointing at a mistake doesn't change the board");
  assert.equal(g.hints, 1);
  g.set(wrongCell, 0);
  const s = g.toSave();
  const back = new CrownsGame(level, s);
  assert.equal(back.hints, 1);
  assert.deepEqual(back.hintSteps, [-1]);
  level.solution.forEach((c, r) => back.set(r * back.n + c, 2));
  assert.ok(back.isWon);
  assert.equal(back.tick(), false, "timer stops after the win");
});

test("sun & moon: givens locked, triples and signs are red, win", () => {
  const level = sunmoon.find((l) => l.signs.length >= 3);
  const g = new SunMoonGame(level);
  const given = g.givens.findIndex((v) => v);
  assert.equal(g.tap(given), null);
  const free = [...Array(36).keys()].filter((i) => !g.isGiven(i));
  const i = free[0];
  assert.equal(g.tap(i), 1);
  assert.equal(g.tap(i), 2);
  assert.equal(g.tap(i), 0);
  // a broken sign
  const [a, b, t] = level.signs.find(([x, y]) => !g.isGiven(x) && !g.isGiven(y)) ?? [];
  if (a !== undefined) {
    g.setValue(a, 1);
    g.setValue(b, t === "=" ? 2 : 1);
    assert.ok(g.conflicts().has(a) && g.conflicts().has(b));
    assert.ok(g.brokenSigns().some(Boolean));
    // not judged straight away: nothing red and no mistake until the screen reveals it
    assert.equal(g.shownConflicts().size, 0);
    assert.ok(!g.shownBrokenSigns().some(Boolean));
    assert.equal(g.mistakes, 0);
    assert.equal(g.reveal(), true);
    assert.ok(g.shownConflicts().has(a) && g.shownBrokenSigns().some(Boolean));
    assert.equal(g.mistakes, 1);
    assert.equal(g.reveal(), false, "the same broken rule doesn't count twice");
    // fixing it clears the red at once
    g.setValue(b, 0);
    assert.equal(g.shownConflicts().size, 0);
    // a wrong move changed back before the reveal is not a mistake
    g.setValue(b, t === "=" ? 2 : 1);
    g.setValue(b, 0);
    assert.equal(g.reveal(), false);
    assert.equal(g.mistakes, 1);
    // undo bringing a broken rule back doesn't count again
    g.undo();
    g.syncRevealed();
    assert.equal(g.reveal(), false);
    assert.equal(g.mistakes, 1);
  }
  // three suns in a row
  const h = new SunMoonGame({ ...level, givens: "0".repeat(36), signs: [] });
  h.setValue(0, 1); h.setValue(1, 1); h.setValue(2, 1);
  assert.deepEqual([...h.conflicts()].sort((x, y) => x - y), [0, 1, 2]);
  // solve with the stored solution
  const w = new SunMoonGame(level);
  [...level.solution].forEach((v, k) => w.setValue(k, Number(v)));
  assert.ok(w.isWon);
  assert.equal(w.mistakes, 0);
});

test("path: start at 1, extend, erase by dragging back, cut by tapping, walls, order", () => {
  const level = paths.find((l) => l.walls.length >= 2);
  const g = new PathGame(level);
  const s = level.solution;
  assert.equal(g.press(s[5]), false, "can't start away from dot 1");
  g.beginGesture();
  assert.equal(g.press(s[0]), true);
  for (let k = 1; k <= 6; k++) g.drag(s[k]);
  assert.deepEqual(g.path, s.slice(0, 7));
  g.drag(s[4]);
  assert.deepEqual(g.path, s.slice(0, 5), "dragging back erases");
  assert.equal(g.endGesture(), true);
  g.beginGesture();
  g.press(s[2]);
  g.endGesture();
  assert.deepEqual(g.path, s.slice(0, 3), "tapping the path cuts it");
  g.undo();
  assert.deepEqual(g.path, s.slice(0, 5), "undo takes back one whole gesture");
  g.undo();
  assert.deepEqual(g.path, [], "…and the drawing gesture before it");
  // the keyboard steps one cell at a time and backs up onto the previous cell
  g.stepToward(s[0]); g.stepToward(s[1]); g.stepToward(s[2]); g.stepToward(s[1]);
  assert.deepEqual(g.path, s.slice(0, 2));
  // a wall blocks
  const [wa, wb] = level.walls[0];
  const w = new PathGame(level);
  w.path = [wa];
  assert.equal(w.canLink(wa, wb), false);
  assert.equal(w.drag(wb), false);
  // the right path wins
  const win = new PathGame(level);
  win.press(s[0]);
  for (const c of s.slice(1)) win.drag(c);
  assert.ok(win.isWon);
  assert.equal(win.mistakes, 0);
  // a saved path comes back
  const back = new PathGame(level, new PathGame(level, { board: s.slice(0, 9).join("."), seconds: 3 }).toSave());
  assert.deepEqual(back.path, s.slice(0, 9));
});

test("path: reaching a number out of order is red and counts a mistake; hint points at the wrong turn", () => {
  // find a level where some free neighbour of the path reaches dot 3 before dot 2
  for (const level of paths) {
    const g = new PathGame(level);
    const d = level.dots;
    if (d.length < 4) continue;
    // straight walk to dot 3 through any free cells (BFS avoiding dot 2)
    const n = g.n, prev = new Map([[d[0], -1]]), q = [d[0]];
    while (q.length) {
      const u = q.shift();
      for (const v of [u - n, u + n, u % n ? u - 1 : -1, u % n < n - 1 ? u + 1 : -1]) {
        if (v < 0 || v >= n * n || prev.has(v) || v === d[1] || !g.canLink(u, v)) continue;
        if (g.label[v] && v !== d[2]) continue;
        prev.set(v, u); q.push(v);
      }
    }
    if (!prev.has(d[2])) continue;
    const route = [];
    for (let c = d[2]; c !== -1; c = prev.get(c)) route.unshift(c);
    g.press(route[0]);
    for (const c of route.slice(1)) g.drag(c);
    assert.ok(g.conflicts().has(d[2]));
    assert.equal(g.mistakes, 1);
    const h = g.hint();
    assert.equal(h.kind, "wrong");
    return;
  }
  assert.fail("no level to test with");
});

test("stats: best run, clean best per board, merge, average, ranking", () => {
  const level = crowns[3];
  let st = emptyStats();
  const g = new CrownsGame(level);
  g.seconds = 90; g.hints = 1;
  level.solution.forEach((c, r) => g.set(r * g.n + c, 2));
  let res = recordWin(st, g, 1000);
  st = res.stats;
  assert.equal(res.previous, null);
  assert.equal(res.improvedClean, false, "hinted runs don't go on the board");
  assert.equal(st.done[level.id].hints, 1);
  const g2 = new CrownsGame(level);
  g2.seconds = 120;
  level.solution.forEach((c, r) => g2.set(r * g2.n + c, 2));
  res = recordWin(st, g2, 2000);
  assert.equal(res.improvedClean, true);
  assert.equal(res.stats.done[level.id].bestSeconds, 120, "a clean run beats a faster hinted run");
  assert.equal(res.stats.bestClean["crowns-easy"].bestSeconds, 120);
  assert.ok(betterRun({ hints: 0, bestSeconds: 50 }, { hints: 0, bestSeconds: 60 }));
  const merged = mergeStats(res.stats, { done: { "crowns-easy-09": { game: "crowns", difficulty: "easy", bestSeconds: 30, hints: 0, mistakes: 0, solvedAt: 5 } }, bestClean: { "crowns-easy": { bestSeconds: 30, levelId: "crowns-easy-09" } } });
  assert.equal(solvedCount(merged, "crowns", "easy"), 2);
  assert.equal(merged.bestClean["crowns-easy"].bestSeconds, 30);
  assert.equal(averageTime(merged, "crowns", "easy"), 75);
  assert.equal(averageTime(merged, "crowns", "easy", "crowns-easy-09"), 120);
  assert.deepEqual(rankEntries([{ name: "b", bestSeconds: 9 }, { name: "a", bestSeconds: 5 }, { name: "x", bestSeconds: -1 }]).map((e) => e.name), ["a", "b"]);
  assert.equal(formatTime(75), "01:15");
  assert.equal(formatTime(3725), "1:02:05");
});

test("summary: results vs best and average, highlights, the step a hint was taken", () => {
  const level = sunmoon[45];
  const g = new SunMoonGame(level);
  g.hint(); g.hint();
  g.seconds = 100;
  const out = summaryLines(g, { previous: { bestSeconds: 130, hints: 0 }, average: 80 });
  assert.match(out.results[0], /New personal best.*0:30 faster/);
  assert.match(out.results[1], /0:20 slower than your Medium average \(01:20\)/);
  assert.deepEqual(out.special, level.highlights);
  assert.equal(out.stuck.length, 2);
  assert.match(out.stuck[0], /^You took a hint at step 1 of \d+: /);
  const p = new PathGame(paths[0]);
  p.hint(); p.hint(); p.hint();
  const po = summaryLines(p, { previous: null, average: null });
  assert.match(po.results[0], /First time/);
  assert.match(po.stuck[1], /cell 2 of 36/);
});

test("nonogram: line check matches the clue rules", () => {
  assert.equal(lineFits([2, 1], [0, 0, 0, 0]), true);
  assert.equal(lineFits([2, 1], [0, 0, 0]), false, "2 + gap + 1 needs 4 squares");
  assert.equal(lineFits([2, 1], [1, 1, 1, 0, 0]), false, "a block of 3 is too long");
  assert.equal(lineFits([2, 1], [1, 2, 0, 0, 0]), false, "the 2 can't start at a filled square next to an X");
  assert.equal(lineFits([2, 1], [0, 1, 1, 2, 1]), true);
  assert.equal(lineFits([], [2, 2, 0]), true);
  assert.equal(lineFits([], [0, 1, 0]), false);
  assert.deepEqual(blocksOf([1, 1, 0, 2, 1]), [2, 1]);
});

test("nonogram: paint a run along a row, one undo step, clear by pressing a filled square", () => {
  const level = nonograms.find((l) => l.difficulty === "medium");
  const g = new NonogramGame(level);
  const n = g.n;
  assert.equal(g.started, false);
  g.beginPaint(0, 1);
  g.paintTo(n + 1);          // mostly sideways → stays in row 1
  g.paintTo(3);
  assert.deepEqual(g.cells.slice(0, 5), [1, 1, 1, 1, 0]);
  g.paintTo(1);              // moving back un-paints
  assert.deepEqual(g.cells.slice(0, 5), [1, 1, 0, 0, 0]);
  assert.equal(g.endPaint(), true);
  assert.equal(g.started, true);
  assert.equal(g.history.length, 1);
  // painting ✕ doesn't overwrite filled squares; pressing a filled square with the fill tool clears the run
  g.beginPaint(2 * n, 2); g.paintTo(2 * n + 3); g.endPaint();
  assert.deepEqual(g.cells.slice(2 * n, 2 * n + 4), [2, 2, 2, 2]);
  g.beginPaint(n * 2 + 1, 1); g.endPaint();
  assert.equal(g.cells[2 * n + 1], 1, "fill replaces the ✕ it starts on");
  g.beginPaint(0, 1); g.paintTo(1); g.paintTo(2); g.endPaint();
  assert.deepEqual(g.cells.slice(0, 3), [0, 0, 0]);
  // a vertical drag stays in its column
  const v = new NonogramGame(level);
  v.beginPaint(1, 1); v.paintTo(2 * n + 2); v.endPaint();
  assert.deepEqual([v.cells[1], v.cells[n + 1], v.cells[2 * n + 1], v.cells[2]], [1, 1, 1, 0]);
  v.undo();
  assert.ok(v.cells.every((x) => x === 0));
});

test("nonogram: broken lines are red and count one mistake; done lines; win ignores ✕ marks", () => {
  // 3x3 picture: top row filled. Row clues 3, 0, 0; column clues 1, 1, 1.
  const tiny = { id: "nonogram-easy-99", game: "nonogram", difficulty: "easy", size: 3, solution: "111000000",
    rows: [[3], [], []], cols: [[1], [1], [1]], steps: [], highlights: [] };
  const t = new NonogramGame(tiny);
  t.set(3, 1);                                   // row 2 (clue 0) breaks
  assert.deepEqual(t.lineStatus(), ["", "bad", "done", "done", "", ""]);   // a 0 line is complete while empty
  assert.ok(t.conflicts().has(3));
  assert.equal(t.mistakes, 1);
  t.set(4, 1);                                   // same broken row, column 2 still fine: no new mistake
  assert.equal(t.mistakes, 1);
  t.set(0, 1);                                   // column 1 now has a block of 2: a new broken line
  assert.equal(t.mistakes, 2);
  assert.deepEqual([...t.brokenLines()].sort(), [1, 3]);
  const level = nonograms.find((l) => l.difficulty === "easy");
  const n = level.size;
  // solve it: fill the picture, ✕ the rest
  const s = new NonogramGame(level);
  for (let i = 0; i < n * n; i++) if (level.solution[i] === "0" && i % 2) s.set(i, 2);
  assert.equal(s.isWon, false);
  for (let i = 0; i < n * n; i++) if (level.solution[i] === "1") s.set(i, 1);
  assert.equal(s.isWon, true);
  assert.ok(s.lineStatus().every((x) => x === "done"));
  assert.equal(s.mistakes, 0);
  assert.equal(s.set(0, 2), false, "no moves after the win");
});

test("nonogram: hints point at a wrong square first, then do the next step; save round-trip", () => {
  const level = nonograms[0];
  const g = new NonogramGame(level);
  const wrongFill = [...level.solution].findIndex((v) => v === "0");
  g.set(wrongFill, 1);
  let h = g.hint();
  assert.equal(h.kind, "wrong");
  assert.deepEqual(h.cells, [wrongFill]);
  assert.match(h.text, /shouldn't be filled/);
  g.set(wrongFill, 0);
  const wrongX = [...level.solution].findIndex((v) => v === "1");
  g.set(wrongX, 2);
  assert.match(g.hint().text, /✕ .* is a mistake/);
  g.set(wrongX, 0);
  h = g.hint();
  assert.equal(h.kind, "step");
  assert.equal(h.text, level.steps[0].text);
  for (const i of level.steps[0].fill) assert.equal(g.cells[i], 1);
  for (const i of level.steps[0].cross) assert.equal(g.cells[i], 2);
  const save = g.toSave();
  const back = new NonogramGame(level, save);
  assert.deepEqual(back.cells, g.cells);
  assert.equal(back.hints, 3);
  assert.equal(makeGame(level).constructor, NonogramGame);
});

console.log(`logic engine OK: ${count} tests`);
