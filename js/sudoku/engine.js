// Sudoku game rules (no DOM, no Firebase). The iOS app has the same logic in RollpaintKit/Sudoku.swift.
//
// Cells are 0..80, row by row. values[i] = 0 (empty) or 1-9. notes[i] = 9-bit mask (bit d-1 = pencil mark d).
// A correct value is locked. A wrong value shows red, counts one mistake and can be erased or overwritten.

export const DIFFICULTIES = ["easy", "medium", "hard", "expert"];
export const DIFFICULTY_NAMES = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };
export const MAX_MISTAKES = 3;
const HISTORY_LIMIT = 500;

export const rowOf = (i) => (i / 9) | 0;
export const colOf = (i) => i % 9;
export const boxOf = (i) => ((i / 27) | 0) * 3 + (((i % 9) / 3) | 0);
export const sees = (a, b) => a !== b && (rowOf(a) === rowOf(b) || colOf(a) === colOf(b) || boxOf(a) === boxOf(b));
export const PEERS = [...Array(81)].map((_, i) => [...Array(81).keys()].filter((j) => sees(i, j)));

export class SudokuGame {
  /** puzzle: { id, difficulty, givens, solution } from sudoku-puzzles.json. save: optional object from toSave(). */
  constructor(puzzle, save = null) {
    this.puzzle = puzzle;
    this.solution = [...puzzle.solution].map(Number);
    this.given = [...puzzle.givens].map((c) => c !== "0");
    this.values = [...puzzle.givens].map(Number);
    this.notes = new Array(81).fill(0);
    this.mistakes = 0;
    this.hints = 0;
    this.seconds = 0;
    this.unranked = false;   // true after "continue anyway": the result won't go on the leaderboard
    this.history = [];       // undo steps: [{ cells: [[i, value, notes], ...] }]
    if (save && save.puzzleId === puzzle.id) this.#restore(save);
  }

  #restore(s) {
    if (typeof s.values === "string" && s.values.length === 81) {
      [...s.values].forEach((c, i) => { if (!this.given[i]) this.values[i] = Number(c) || 0; });
    }
    if (Array.isArray(s.notes) && s.notes.length === 81) {
      this.notes = s.notes.map((m, i) => (this.values[i] ? 0 : (m | 0) & 0x1ff));
    }
    this.mistakes = clampInt(s.mistakes, 0, MAX_MISTAKES);
    this.hints = clampInt(s.hints, 0, 81);
    this.seconds = clampInt(s.seconds, 0, 1e7);
    this.unranked = !!s.unranked;
  }

  // ----- state -----

  isGiven(i) { return this.given[i]; }
  isCorrect(i) { return this.values[i] !== 0 && this.values[i] === this.solution[i]; }
  isWrong(i) { return this.values[i] !== 0 && this.values[i] !== this.solution[i]; }
  /** Given or correctly filled: can't be changed. */
  isLocked(i) { return this.given[i] || this.isCorrect(i); }
  get isWon() { return this.values.every((v, i) => v === this.solution[i]); }
  /** Three mistakes and the player hasn't chosen "continue anyway". */
  get isOver() { return this.mistakes >= MAX_MISTAKES && !this.unranked; }
  get canPlay() { return !this.isWon && !this.isOver; }
  /** A clean solve: no hints and fewer than 3 mistakes. Only these go on the leaderboard. */
  get isClean() { return this.hints === 0 && this.mistakes < MAX_MISTAKES && !this.unranked; }
  get canUndo() { return this.history.length > 0 && this.canPlay; }
  /** How many cells correctly hold digit d (9 = all placed, so the pad button dims). */
  placedCount(d) { let n = 0; for (let i = 0; i < 81; i++) if (this.values[i] === d && this.solution[i] === d) n++; return n; }
  hasNote(i, d) { return (this.notes[i] & (1 << (d - 1))) !== 0; }

  // ----- moves -----

  #remember(cells) {
    this.history.push({ cells: cells.map((i) => [i, this.values[i], this.notes[i]]) });
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
  }

  /**
   * Puts digit d in cell i. Removes d from the notes in the same row, column and box.
   * Returns "correct", "wrong" or null when nothing happened.
   */
  place(i, d) {
    if (!this.canPlay || this.isLocked(i) || d < 1 || d > 9 || this.values[i] === d) return null;
    const bit = 1 << (d - 1);
    const touched = [i, ...PEERS[i].filter((p) => this.notes[p] & bit)];
    this.#remember(touched);
    this.values[i] = d;
    this.notes[i] = 0;
    for (const p of touched) if (p !== i) this.notes[p] &= ~bit;
    if (d === this.solution[i]) return "correct";
    this.mistakes = Math.min(MAX_MISTAKES, this.mistakes + 1);
    return "wrong";
  }

  /** Toggles pencil mark d in an empty cell. */
  toggleNote(i, d) {
    if (!this.canPlay || this.values[i] !== 0 || d < 1 || d > 9) return false;
    this.#remember([i]);
    this.notes[i] ^= 1 << (d - 1);
    return true;
  }

  /** Clears a wrong value or the notes of a cell. */
  erase(i) {
    if (!this.canPlay || this.isLocked(i) || (this.values[i] === 0 && this.notes[i] === 0)) return false;
    this.#remember([i]);
    this.values[i] = 0;
    this.notes[i] = 0;
    return true;
  }

  undo() {
    if (!this.canUndo) return false;
    for (const [i, v, n] of this.history.pop().cells) { this.values[i] = v; this.notes[i] = n; }
    return true;
  }

  /**
   * Fills one cell with its correct digit: the selected cell if it isn't solved yet, otherwise the first unsolved
   * cell. Counts one hint. Returns the cell index, or -1.
   */
  hint(selected = -1) {
    if (!this.canPlay) return -1;
    let i = selected >= 0 && selected < 81 && !this.isLocked(selected) ? selected : -1;
    if (i < 0) i = this.values.findIndex((v, k) => v !== this.solution[k]);
    if (i < 0) return -1;
    const d = this.solution[i], bit = 1 << (d - 1);
    const touched = [i, ...PEERS[i].filter((p) => this.notes[p] & bit)];
    this.#remember(touched);
    this.values[i] = d;
    this.notes[i] = 0;
    for (const p of touched) if (p !== i) this.notes[p] &= ~bit;
    this.hints++;
    return i;
  }

  /** After 3 mistakes: keep playing, but the result won't count for the leaderboard. */
  continueAnyway() { if (this.mistakes >= MAX_MISTAKES) this.unranked = true; }

  tick(seconds = 1) { if (this.canPlay) this.seconds += seconds; }

  // ----- saving -----

  /** Plain object for localStorage / Firestore (users/{uid}/sudokuSaves/{difficulty}). */
  toSave() {
    return {
      puzzleId: this.puzzle.id,
      values: this.values.join(""),
      notes: this.notes.slice(),
      mistakes: this.mistakes,
      hints: this.hints,
      seconds: this.seconds,
      unranked: this.unranked,
    };
  }
}

function clampInt(x, lo, hi) {
  const n = Number.isFinite(x) ? Math.floor(x) : lo;
  return Math.max(lo, Math.min(hi, n));
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return (h ? `${h}:` : "") + `${mm}:${String(r).padStart(2, "0")}`;
}

// ----- per-player records (pure helpers, shared by the app and the tests) -----
//
// stats = {
//   done:      { [puzzleId]: { difficulty, bestSeconds, mistakes, hints, solvedAt } }   best run per puzzle
//   bestClean: { [difficulty]: { bestSeconds, mistakes, hints, puzzleId } }            fastest clean solve
// }

export function emptyStats() { return { done: {}, bestClean: {} }; }

/** Records a win. Returns { stats, improvedClean } — improvedClean is true if this is a new best clean time. */
export function recordSolve(stats, game, now = Date.now()) {
  const out = { done: { ...stats.done }, bestClean: { ...stats.bestClean } };
  const { id, difficulty } = game.puzzle;
  const run = { difficulty, bestSeconds: Math.max(1, game.seconds), mistakes: game.mistakes, hints: game.hints, solvedAt: now };
  const prev = out.done[id];
  if (!prev || run.bestSeconds < prev.bestSeconds) out.done[id] = run;
  let improvedClean = false;
  if (game.isClean) {
    const best = out.bestClean[difficulty];
    if (!best || run.bestSeconds < best.bestSeconds) {
      out.bestClean[difficulty] = { bestSeconds: run.bestSeconds, mistakes: run.mistakes, hints: 0, puzzleId: id };
      improvedClean = true;
    }
  }
  return { stats: out, improvedClean };
}

const validRun = (r) => r && Number.isInteger(r.bestSeconds) && r.bestSeconds > 0
  && Number.isInteger(r.mistakes) && r.mistakes >= 0 && r.mistakes <= MAX_MISTAKES
  && Number.isInteger(r.hints) && r.hints >= 0;

/** Keeps the fastest run per puzzle and the fastest clean solve per difficulty from both sides. */
export function mergeStats(a, b) {
  const out = emptyStats();
  for (const src of [a, b]) {
    for (const [id, r] of Object.entries(src?.done ?? {})) {
      if (!validRun(r)) continue;
      if (!out.done[id] || r.bestSeconds < out.done[id].bestSeconds) {
        out.done[id] = { difficulty: r.difficulty, bestSeconds: r.bestSeconds, mistakes: r.mistakes, hints: r.hints, solvedAt: r.solvedAt ?? 0 };
      }
    }
    for (const [d, r] of Object.entries(src?.bestClean ?? {})) {
      if (!DIFFICULTIES.includes(d) || !validRun(r) || r.hints !== 0 || r.mistakes >= MAX_MISTAKES) continue;
      if (!out.bestClean[d] || r.bestSeconds < out.bestClean[d].bestSeconds) {
        out.bestClean[d] = { bestSeconds: r.bestSeconds, mistakes: r.mistakes, hints: 0, puzzleId: r.puzzleId };
      }
    }
  }
  return out;
}

/** Picks the next puzzle for a difficulty: the first one not solved yet, or (all solved) a random one. */
export function nextPuzzle(puzzles, difficulty, stats, rng = Math.random) {
  const list = puzzles.filter((p) => p.difficulty === difficulty);
  return list.find((p) => !stats.done[p.id]) ?? list[Math.floor(rng() * list.length)];
}

/** Fastest first; ties go to fewer mistakes, then name. */
export function rankSudoku(entries) {
  return [...entries].sort((a, b) => a.bestSeconds - b.bestSeconds || a.mistakes - b.mistakes || String(a.name).localeCompare(String(b.name)));
}
