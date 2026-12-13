// Sudoku game rules (js/sudoku/engine.js): placing, notes, mistakes, hints, undo, win, save/restore, records.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SudokuGame, PEERS, MAX_MISTAKES, recordSolve, mergeStats, emptyStats, nextPuzzle, rankSudoku, formatTime } from "../js/sudoku/engine.js";

const { puzzles } = JSON.parse(readFileSync(new URL("../sudoku-puzzles.json", import.meta.url)));
const puzzle = puzzles[0];
const empties = (g) => [...Array(81).keys()].filter((i) => !g.isGiven(i));
const wrongDigit = (g, i) => (g.solution[i] % 9) + 1;
let n = 0;
const test = (name, fn) => { fn(); n++; };

test("givens are locked", () => {
  const g = new SudokuGame(puzzle);
  const i = [...Array(81).keys()].find((k) => g.isGiven(k));
  assert.equal(g.place(i, wrongDigit(g, i)), null);
  assert.equal(g.erase(i), false);
});

test("correct placement locks the cell", () => {
  const g = new SudokuGame(puzzle);
  const i = empties(g)[0];
  assert.equal(g.place(i, g.solution[i]), "correct");
  assert.ok(g.isLocked(i));
  assert.equal(g.place(i, wrongDigit(g, i)), null);
  assert.equal(g.mistakes, 0);
});

test("placing clears that digit from notes in row, column and box only", () => {
  const g = new SudokuGame(puzzle);
  const [i, ...rest] = empties(g);
  const d = g.solution[i];
  const peer = rest.find((p) => PEERS[i].includes(p));
  const far = rest.find((p) => !PEERS[i].includes(p));
  g.toggleNote(peer, d); g.toggleNote(peer, (d % 9) + 1); g.toggleNote(far, d);
  g.place(i, d);
  assert.equal(g.hasNote(peer, d), false);
  assert.equal(g.hasNote(peer, (d % 9) + 1), true);
  assert.equal(g.hasNote(far, d), true);
});

test("wrong numbers count mistakes, 3 ends the game, continue anyway makes it unranked", () => {
  const g = new SudokuGame(puzzle);
  const i = empties(g)[0];
  for (let k = 1; k <= MAX_MISTAKES; k++) {
    const d = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((x) => x !== g.solution[i] && x !== g.values[i])[0];
    assert.equal(g.place(i, d), "wrong");
    assert.ok(g.isWrong(i));
    assert.equal(g.mistakes, k);
  }
  assert.ok(g.isOver);
  assert.equal(g.place(empties(g)[1], 1), null, "no moves after game over");
  g.continueAnyway();
  assert.ok(!g.isOver && g.unranked && !g.isClean);
  assert.equal(g.place(i, g.solution[i]), "correct");
  assert.equal(g.mistakes, MAX_MISTAKES);
});

test("erase clears wrong values and notes", () => {
  const g = new SudokuGame(puzzle);
  const [a, b] = empties(g);
  g.place(a, wrongDigit(g, a));
  assert.ok(g.erase(a));
  assert.equal(g.values[a], 0);
  g.toggleNote(b, 4);
  assert.ok(g.erase(b));
  assert.equal(g.notes[b], 0);
});

test("undo restores value and the notes it cleared, but not mistakes", () => {
  const g = new SudokuGame(puzzle);
  const [i, ...rest] = empties(g);
  const d = g.solution[i];
  const peer = rest.find((p) => PEERS[i].includes(p));
  g.toggleNote(peer, d);
  g.place(i, wrongDigit(g, i));
  g.place(i, d);
  assert.ok(g.undo());
  assert.equal(g.values[i], wrongDigit(g, i));
  assert.ok(g.undo());
  assert.equal(g.values[i], 0);
  assert.ok(g.hasNote(peer, d));
  assert.equal(g.mistakes, 1);
});

test("hint fills the selected cell, or the first unsolved one", () => {
  const g = new SudokuGame(puzzle);
  const cells = empties(g);
  assert.equal(g.hint(cells[3]), cells[3]);
  assert.equal(g.values[cells[3]], g.solution[cells[3]]);
  assert.equal(g.hint(cells[3]), cells[0]);
  assert.equal(g.hints, 2);
  assert.ok(!g.isClean);
});

test("filling every cell wins; pad counts reach 9", () => {
  const g = new SudokuGame(puzzle);
  for (const i of empties(g)) g.place(i, g.solution[i]);
  assert.ok(g.isWon && g.isClean);
  for (let d = 1; d <= 9; d++) assert.equal(g.placedCount(d), 9);
  g.tick(5);
  assert.equal(g.seconds, 0, "timer stops after the win");
});

test("save and restore", () => {
  const g = new SudokuGame(puzzle);
  const [a, b, c] = empties(g);
  g.place(a, wrongDigit(g, a)); g.toggleNote(b, 7); g.hint(c); g.tick(42);
  const s = JSON.parse(JSON.stringify(g.toSave()));
  const h = new SudokuGame(puzzle, s);
  assert.deepEqual(h.toSave(), g.toSave());
  assert.ok(h.isWrong(a) && h.hasNote(b, 7) && h.isCorrect(c));
  const other = new SudokuGame(puzzles[1], s);
  assert.equal(other.seconds, 0, "a save for another puzzle is ignored");
});

test("records: best time per puzzle, best clean per difficulty, merge", () => {
  const g = new SudokuGame(puzzle);
  for (const i of empties(g)) g.place(i, g.solution[i]);
  g.seconds = 300;
  let { stats, improvedClean } = recordSolve(emptyStats(), g, 1);
  assert.ok(improvedClean);
  g.seconds = 400;
  ({ stats, improvedClean } = recordSolve(stats, g, 2));
  assert.ok(!improvedClean);
  assert.equal(stats.done[puzzle.id].bestSeconds, 300);
  const other = { done: { [puzzle.id]: { difficulty: "easy", bestSeconds: 200, mistakes: 1, hints: 2, solvedAt: 5 } }, bestClean: { easy: { bestSeconds: 999, mistakes: 0, hints: 1, puzzleId: "x" } } };
  const m = mergeStats(stats, other);
  assert.equal(m.done[puzzle.id].bestSeconds, 200);
  assert.equal(m.bestClean.easy.bestSeconds, 300, "entries with hints are never clean");
  assert.equal(nextPuzzle(puzzles, "easy", m).id, puzzles.filter((p) => p.difficulty === "easy")[1].id);
});

test("ranking and time format", () => {
  const r = rankSudoku([{ name: "b", bestSeconds: 90, mistakes: 1 }, { name: "a", bestSeconds: 90, mistakes: 0 }, { name: "c", bestSeconds: 30, mistakes: 2 }]);
  assert.deepEqual(r.map((e) => e.name), ["c", "a", "b"]);
  assert.equal(formatTime(65), "1:05");
  assert.equal(formatTime(3725), "1:02:05");
});

console.log(`ok: ${n} sudoku engine tests`);
