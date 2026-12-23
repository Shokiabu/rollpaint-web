// Crowns, Sun & Moon, Path and Nonogram: game rules, hints and saved stats. No DOM here (tested in Node, mirrored
// in RollpaintKit/Logic*.swift on iOS). Levels come from crowns-levels.json, sunmoon-levels.json, path-levels.json
// and nonogram-levels.json.

export const GAMES = ["crowns", "sunmoon", "path", "nonogram"];
export const GAME_NAMES = { crowns: "Crowns", sunmoon: "Sun & Moon", path: "Path", nonogram: "Nonogram" };
export const LEVEL_DIFFICULTIES = ["easy", "medium", "hard"];
export const LEVEL_DIFFICULTY_NAMES = { easy: "Easy", medium: "Medium", hard: "Hard" };
export const LEVELS_PER_DIFFICULTY = 30;

// Region colours, in region-index order. Picked to stay apart for colour-blind players (hue AND lightness differ);
// the names are used in hint and highlight sentences.
export const REGION_COLORS = [
  ["apricot", "#F2B860"], ["sky", "#8CCBF0"], ["jade", "#5FC0A0"], ["lemon", "#F2E77A"], ["cobalt", "#6C9AD6"],
  ["vermilion", "#E8875A"], ["orchid", "#D89CC4"], ["stone", "#B9B4AC"], ["moss", "#A3B35E"], ["lavender", "#B6A6E0"],
];

export const TECHNIQUE_NAMES = {
  crowns: {
    "region-single": "Last cell in a region", "row-single": "Last cell in a row", "col-single": "Last cell in a column",
    "region-line": "Region inside one line", "line-region": "Line inside one region", "blocker": "Blocking cell",
    "pair": "Region pair", "line-pair": "Line pair", "group": "Region group", "line-group": "Line group", "chain": "Dead-end chain",
  },
  sunmoon: {
    "pair": "Pair", "gap": "Gap", "sign": "Sign", "full": "Full line", "sign-count": "Sign count",
    "line-few": "Finish a short line", "line-all": "Line check", "chain": "Chain",
  },
  path: { "forced": "Only two ways", "order": "Number order", "dead-end": "Dead end", "bridge": "Only way in", "chain": "Look-ahead" },
  nonogram: { "zero": "Empty line", "fit": "Exact fit", "finish": "Line complete", "overlap": "Overlap", "line": "Line logic", "probe": "What-if" },
};

export const levelNumber = (id) => Number(id.split("-")[2]);
export const levelTitle = (level) => `${LEVEL_DIFFICULTY_NAMES[level.difficulty]} ${levelNumber(level.id)}`;
export const cellName = (n, i) => `row ${Math.floor(i / n) + 1}, column ${(i % n) + 1}`;

export function formatTime(s) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

// ---------- shared game state: timer, hints, mistakes, undo ----------

class LogicGame {
  constructor(level, save) {
    this.level = level;
    this.n = level.size;
    this.seconds = save?.seconds ?? 0;
    this.hints = save?.hints ?? 0;
    this.mistakes = save?.mistakes ?? 0;
    this.hintSteps = save?.hintSteps ? [...save.hintSteps] : []; // step index per hint (-1 = pointed at a mistake)
    this.started = (save?.seconds ?? 0) > 0 || (save?.board ?? "") !== "";
    this.history = [];
  }

  /** The timer runs from the first move until the win. */
  tick(dt = 1) {
    if (!this.started || this.isWon) return false;
    this.seconds += dt;
    return true;
  }

  get canUndo() { return this.history.length > 0 && !this.isWon; }

  remember() {
    this.history.push(this.snapshot());
    if (this.history.length > 500) this.history.shift();
  }

  /** Call after a move: starts the timer and counts a mistake if the move broke a rule that wasn't broken before. */
  moved(before) {
    this.started = true;
    const after = this.conflicts();
    for (const c of after) if (!before.has(c)) { this.mistakes++; return true; }
    return false;
  }

  undo() {
    if (!this.canUndo) return false;
    this.restore(this.history.pop());
    return true;
  }

  /** Back to the start. The timer keeps running (and keeps its time). */
  restart() {
    if (this.isWon) return false;
    this.remember();
    this.restore(this.emptyBoard());
    this.started = true;
    return true;
  }

  toSave() {
    return { levelId: this.level.id, game: this.level.game, board: this.encode(), seconds: this.seconds, hints: this.hints, mistakes: this.mistakes, hintSteps: this.hintSteps.slice(-200) };
  }

  /**
   * Hint: points at a wrong cell first (no change to the board); otherwise does the next step of the logical
   * solve and explains it. Returns { kind: "wrong" | "step", cells, text, step } or null.
   */
  hint() {
    if (this.isWon) return null;
    const wrong = this.firstWrong();
    if (wrong) {
      this.hints++;
      this.hintSteps.push(-1);
      this.started = true;
      return { kind: "wrong", ...wrong, step: -1 };
    }
    const next = this.nextStep();
    if (!next) return null;
    this.remember();
    this.applyStep(next);
    this.hints++;
    this.hintSteps.push(next.record ?? next.index);
    this.started = true;
    return { kind: "step", ...next };
  }

  /** For the summary: where a hint was taken and which technique that step needed. */
  hintInfo(k) {
    const s = this.level.steps[k];
    return s ? { where: `step ${k + 1} of ${this.level.steps.length}`, tech: s.tech } : null;
  }
}

// ---------- Crowns ----------
// Board: one value per cell, 0 empty, 1 X mark, 2 crown.

export class CrownsGame extends LogicGame {
  constructor(level, save) {
    super(level, save);
    const n = this.n;
    this.region = [...level.regions].map(Number);
    this.cells = save?.board?.length === n * n ? [...save.board].map(Number) : new Array(n * n).fill(0);
    this.solutionCells = new Set(level.solution.map((c, r) => r * n + c));
    this.neighbors = [];
    for (let i = 0; i < n * n; i++) {
      const r = Math.floor(i / n), c = i % n, out = [];
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if ((dr || dc) && r + dr >= 0 && r + dr < n && c + dc >= 0 && c + dc < n) out.push((r + dr) * n + c + dc);
      }
      this.neighbors.push(out);
    }
  }

  snapshot() { return this.cells.slice(); }
  restore(s) { this.cells = s.slice(); }
  emptyBoard() { return new Array(this.n * this.n).fill(0); }
  encode() { return this.cells.join(""); }

  /** Tap: empty → X → crown → empty. Returns the new value, or null if nothing changed. */
  tap(i) {
    if (this.isWon) return null;
    const before = this.conflicts();
    this.remember();
    this.cells[i] = (this.cells[i] + 1) % 3;
    this.moved(before);
    return this.cells[i];
  }

  /** Dragging across cells puts X marks on the empty ones. Call beginDrag once per gesture, then mark(i). */
  beginDrag() { if (!this.isWon) this.remember(); }
  endDrag() {
    const last = this.history[this.history.length - 1];
    if (last && last.join("") === this.cells.join("")) this.history.pop(); // nothing changed: no empty undo step
  }
  mark(i) {
    if (this.isWon || this.cells[i] !== 0) return false;
    this.cells[i] = 1;
    this.started = true;
    return true;
  }

  set(i, v) {
    if (this.isWon || this.cells[i] === v) return false;
    const before = this.conflicts();
    this.remember();
    this.cells[i] = v;
    this.moved(before);
    return true;
  }

  crowns() { const out = []; this.cells.forEach((v, i) => { if (v === 2) out.push(i); }); return out; }

  /** Crowns that break a rule: same row, column or region as another crown, or touching one. */
  conflicts() {
    const n = this.n, bad = new Set(), cs = this.crowns();
    for (let a = 0; a < cs.length; a++) for (let b = a + 1; b < cs.length; b++) {
      const i = cs[a], j = cs[b];
      const same = Math.floor(i / n) === Math.floor(j / n) || i % n === j % n || this.region[i] === this.region[j];
      const touch = this.neighbors[i].includes(j);
      if (same || touch) { bad.add(i); bad.add(j); }
    }
    return bad;
  }

  /** Cells a crown rules out (used to show faint dots and to decide whether a hint's X marks are already known). */
  attacked() {
    const n = this.n, out = new Set();
    for (const i of this.crowns()) {
      const r = Math.floor(i / n), c = i % n;
      for (let j = 0; j < n * n; j++) {
        if (j === i) continue;
        if (Math.floor(j / n) === r || j % n === c || this.region[j] === this.region[i] || this.neighbors[i].includes(j)) out.add(j);
      }
    }
    return out;
  }

  get isWon() {
    const cs = this.crowns();
    return cs.length === this.n && cs.every((i) => this.solutionCells.has(i));
  }

  firstWrong() {
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] === 2 && !this.solutionCells.has(i)) {
        return { cells: [i], text: `The crown at ${cellName(this.n, i)} can't be right. Take it away and look again.` };
      }
    }
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] === 1 && this.solutionCells.has(i)) {
        return { cells: [i], text: `The X at ${cellName(this.n, i)} is a mistake: a crown belongs there.` };
      }
    }
    return null;
  }

  nextStep() {
    const att = this.attacked();
    const steps = this.level.steps;
    for (let k = 0; k < steps.length; k++) {
      const s = steps[k];
      if (s.crown !== undefined) {
        if (this.cells[s.crown] !== 2) return { index: k, cells: [s.crown], text: s.text, tech: s.tech };
      } else if (s.marks.some((i) => this.cells[i] !== 1 && !att.has(i))) {
        return { index: k, cells: s.marks.filter((i) => this.cells[i] !== 1 && !att.has(i)), text: s.text, tech: s.tech };
      }
    }
    return null;
  }

  applyStep(s) {
    const step = this.level.steps[s.index];
    if (step.crown !== undefined) this.cells[step.crown] = 2;
    else for (const i of s.cells) this.cells[i] = 1;
  }
}

// ---------- Sun & Moon ----------
// Board: 0 empty, 1 sun, 2 moon. Given cells are locked.

export class SunMoonGame extends LogicGame {
  constructor(level, save) {
    super(level, save);
    this.givens = [...level.givens].map(Number);
    this.solution = [...level.solution].map(Number);
    const fromSave = save?.board?.length === 36 ? [...save.board].map(Number) : null;
    this.cells = fromSave ? fromSave.map((v, i) => this.givens[i] || v) : this.givens.slice();
    this.revealed = this.conflicts();
  }

  snapshot() { return this.cells.slice(); }
  restore(s) { this.cells = s.slice(); }
  emptyBoard() { return this.givens.slice(); }
  encode() { return this.cells.join(""); }
  isGiven(i) { return this.givens[i] !== 0; }

  /** Tap: empty → sun → moon → empty. */
  tap(i) {
    if (this.isWon || this.isGiven(i)) return null;
    return this.setValue(i, (this.cells[i] + 1) % 3) ? this.cells[i] : null;
  }

  setValue(i, v) {
    if (this.isWon || this.isGiven(i) || this.cells[i] === v) return false;
    const before = this.conflicts();
    this.remember();
    this.cells[i] = v;
    this.started = true; // no instant judgement: the screen calls reveal() a moment later
    return true;
  }

  /**
   * Sun & Moon doesn't flag a broken rule the instant you make a move (with only two symbols that would give the
   * answer away). The screen calls reveal() a second after the last move: new broken rules turn red then, and a
   * mistake counts only if the broken rule is still on the board. Returns true when a new mistake was counted.
   */
  reveal() {
    const now = this.conflicts();
    const fresh = [...now].some((i) => !this.revealed.has(i));
    if (fresh) this.mistakes++;
    this.revealed = now;
    return fresh;
  }

  /** After undo / restart: show what's on the board as it is, without counting a mistake. */
  syncRevealed() { this.revealed = this.conflicts(); }

  /** Red cells: broken rules that were revealed and still hold (fixing one clears it at once). */
  shownConflicts() { return new Set([...this.conflicts()].filter((i) => this.revealed.has(i))); }

  /** Red signs, same idea. */
  shownBrokenSigns() {
    return this.brokenSigns().map((b, k) => b && this.revealed.has(this.level.signs[k][0]) && this.revealed.has(this.level.signs[k][1]));
  }

  /** Cells that break a rule: more than 3 of a symbol in a line, three in a row, or a broken sign. */
  conflicts() {
    const g = this.cells, bad = new Set();
    for (let k = 0; k < 6; k++) {
      for (const line of [[0, 1, 2, 3, 4, 5].map((c) => k * 6 + c), [0, 1, 2, 3, 4, 5].map((r) => r * 6 + k)]) {
        for (const v of [1, 2]) {
          const cs = line.filter((i) => g[i] === v);
          if (cs.length > 3) cs.forEach((i) => bad.add(i));
        }
        for (let j = 2; j < 6; j++) {
          const v = g[line[j]];
          if (v && g[line[j - 1]] === v && g[line[j - 2]] === v) [line[j], line[j - 1], line[j - 2]].forEach((i) => bad.add(i));
        }
      }
    }
    for (const [a, b, t] of this.level.signs) {
      if (g[a] && g[b] && (g[a] === g[b]) !== (t === "=")) { bad.add(a); bad.add(b); }
    }
    return bad;
  }

  /** Signs that are broken right now (shown in red). */
  brokenSigns() {
    const g = this.cells;
    return this.level.signs.map(([a, b, t]) => !!(g[a] && g[b] && (g[a] === g[b]) !== (t === "=")));
  }

  get filled() { return this.cells.filter((v) => v).length; }
  get isWon() { return this.cells.every((v, i) => v === this.solution[i]); }

  firstWrong() {
    for (let i = 0; i < 36; i++) {
      if (this.cells[i] && this.cells[i] !== this.solution[i]) {
        return { cells: [i], text: `${cellName(6, i).replace(/^r/, "R")} is wrong: it should be a ${this.solution[i] === 1 ? "sun" : "moon"}, not a ${this.cells[i] === 1 ? "sun" : "moon"}.` };
      }
    }
    return null;
  }

  nextStep() {
    const steps = this.level.steps;
    for (let k = 0; k < steps.length; k++) {
      const todo = steps[k].place.filter(([i, v]) => this.cells[i] !== v);
      if (todo.length) return { index: k, cells: todo.map(([i]) => i), text: steps[k].text, tech: steps[k].tech };
    }
    return null;
  }

  applyStep(s) {
    for (const [i, v] of this.level.steps[s.index].place) this.cells[i] = v;
  }
}

// ---------- Path ----------
// Board: the drawn path, a list of cells starting at dot 1.

const linkKey = (a, b) => (a < b ? a * 1000 + b : b * 1000 + a);

export class PathGame extends LogicGame {
  constructor(level, save) {
    super(level, save);
    const n = this.n;
    this.walls = new Set(level.walls.map(([a, b]) => linkKey(a, b)));
    this.label = new Array(n * n).fill(0);
    level.dots.forEach((c, k) => { this.label[c] = k + 1; });
    this.path = save?.board ? save.board.split(".").filter((x) => x !== "").map(Number) : [];
    if (!this.validPrefix(this.path)) this.path = [];
    this.stepOf = new Map();       // link → hint step index
    level.steps.forEach((s, k) => { for (const [a, b] of s.links) this.stepOf.set(linkKey(a, b), k); });
  }

  validPrefix(p) {
    if (!p.length) return true;
    if (p[0] !== this.level.dots[0] || new Set(p).size !== p.length) return false;
    for (let i = 1; i < p.length; i++) if (!this.canLink(p[i - 1], p[i])) return false;
    return true;
  }

  snapshot() { return this.path.slice(); }
  restore(s) { this.path = s.slice(); }
  emptyBoard() { return []; }
  encode() { return this.path.join("."); }

  get head() { return this.path[this.path.length - 1]; }
  get dots() { return this.level.dots; }

  canLink(a, b) {
    const n = this.n;
    const adjacent = (Math.abs(a - b) === 1 && Math.floor(a / n) === Math.floor(b / n)) || Math.abs(a - b) === n;
    return adjacent && !this.walls.has(linkKey(a, b));
  }

  /** A finger/mouse gesture: everything between begin and end is one undo step. */
  beginGesture() { this.gestureStart = this.path.slice(); }
  endGesture() {
    const before = this.gestureStart;
    this.gestureStart = null;
    if (!before || before.join() === this.path.join()) return false;
    this.history.push(before);
    if (this.history.length > 500) this.history.shift();
    return true;
  }

  /**
   * Start of a touch/click on a cell. On the path: cut it there (tapping cuts). At dot 1 with no path: start.
   * Next to the end of the path: extend. Returns true if it can be dragged from here.
   * Wrap in beginGesture/endGesture so it can be undone.
   */
  press(i) {
    if (this.isWon) return false;
    const k = this.path.indexOf(i);
    if (k >= 0) {
      if (k < this.path.length - 1) { this.path.length = k + 1; this.started = true; }
      return true;
    }
    if (!this.path.length) {
      if (i !== this.dots[0]) return false;
      this.path = [i];
      this.started = true;
      return true;
    }
    if (this.canLink(this.head, i)) { this.extendTo(i); return true; }
    return false;
  }

  /** The finger moved onto cell i during a drag. Going back over the path erases it back to that point. */
  drag(i) {
    if (this.isWon || !this.path.length || i === this.head) return false;
    const k = this.path.indexOf(i);
    if (k >= 0) { this.path.length = k + 1; return true; }
    if (this.canLink(this.head, i)) { this.extendTo(i); return true; }
    // a fast drag skipped cells: walk there one cell at a time in a straight line
    const n = this.n, h = this.head;
    const dr = Math.floor(i / n) - Math.floor(h / n), dc = (i % n) - (h % n);
    if (dr && dc) return false;
    const step = dr ? Math.sign(dr) * n : Math.sign(dc);
    let moved = false;
    for (let c = h + step; ; c += step) {
      if (this.path.includes(c) || !this.canLink(this.head, c)) break;
      this.extendTo(c);
      moved = true;
      if (c === i) break;
    }
    return moved;
  }

  extendTo(i) {
    const before = this.conflicts();
    this.path.push(i);
    this.moved(before);
  }

  /** One step from the keyboard: extend toward a neighbour, or step back if it is the previous cell. */
  stepToward(i) {
    if (this.isWon) return false;
    if (!this.path.length) { this.remember(); return this.press(this.dots[0]); }
    if (this.path.length >= 2 && this.path[this.path.length - 2] === i) { this.remember(); this.path.pop(); return true; }
    if (this.path.includes(i) || !this.canLink(this.head, i)) return false;
    this.remember();
    this.extendTo(i);
    return true;
  }

  /** Path cells that break a rule: a number reached out of order, or the path going on past the last number. */
  conflicts() {
    const bad = new Set();
    let next = 1;
    const K = this.dots.length;
    for (let k = 0; k < this.path.length; k++) {
      const c = this.path[k], l = this.label[c];
      if (next > K) { bad.add(c); continue; }
      if (l) {
        if (l === next) next++;
        else { bad.add(c); }
      }
    }
    return bad;
  }

  /** How many numbers have been reached in order. */
  get reached() {
    let next = 1;
    for (const c of this.path) if (this.label[c] === next) next++;
    return next - 1;
  }

  get isWon() {
    const s = this.level.solution;
    return this.path.length === s.length && this.path.every((c, k) => c === s[k]);
  }

  /** All cells covered but the rules are broken somewhere (used for a gentle message). */
  get isFullButWrong() { return this.path.length === this.n * this.n && !this.isWon; }

  firstWrong() {
    const s = this.level.solution;
    for (let k = 0; k < this.path.length; k++) {
      if (this.path[k] !== s[k]) {
        return { cells: [this.path[k]], text: `The path goes wrong at ${cellName(this.n, this.path[k])}. Tap the cell before it to cut the path there.`, cut: k };
      }
    }
    return null;
  }

  nextStep() {
    const s = this.level.solution;
    if (!this.path.length) return { index: this.stepOf.get(linkKey(s[0], s[1])), record: 0, cells: [s[0]], start: true, text: "The path starts at dot 1.", tech: "forced" };
    if (this.path.length >= s.length) return null;
    const a = this.path[this.path.length - 1], b = s[this.path.length];
    const index = this.stepOf.get(linkKey(a, b));
    const step = this.level.steps[index];
    return { index, record: this.path.length, cells: [b], text: step.text + (step.why ? " " + step.why : ""), tech: step.tech };
  }

  /** Path hints are recorded by position on the path (cell k+1 of n²). */
  hintInfo(k) {
    const s = this.level.solution;
    if (k <= 0) return { where: `the start (cell 1 of ${s.length})`, tech: "forced" };
    if (k >= s.length) return null;
    const step = this.level.steps[this.stepOf.get(linkKey(s[k - 1], s[k]))];
    return { where: `cell ${k + 1} of ${s.length}`, tech: step?.tech ?? "forced" };
  }

  applyStep(s) {
    if (s.start) { this.path = [this.dots[0]]; return; }
    this.path.push(s.cells[0]);
  }
}

// ---------- Nonogram ----------
// Board: 0 empty, 1 filled, 2 X (marked empty). Only filled squares count for the win.

/** Can the blocks of `clue` still be placed in this line? state: 0 unknown, 1 filled, 2 marked empty. */
export function lineFits(clue, state) {
  const n = state.length, J = clue.length;
  const memo = new Map();
  const can = (i, j) => {
    if (i >= n) return j === J;
    const key = i * 32 + j;
    if (memo.has(key)) return memo.get(key);
    let ok = state[i] !== 1 && can(i + 1, j);
    if (!ok && j < J) {
      const len = clue[j];
      if (i + len <= n) {
        let fits = true;
        for (let k = i; k < i + len; k++) if (state[k] === 2) { fits = false; break; }
        if (fits && (i + len === n || state[i + len] !== 1)) ok = can(i + len + 1, j + 1);
      }
    }
    memo.set(key, ok);
    return ok;
  };
  return can(0, 0);
}

/** The blocks of filled squares in a line, e.g. [2, 1]. */
export function blocksOf(state) {
  const out = [];
  let k = 0;
  for (const v of state) {
    if (v === 1) k++;
    else if (k) { out.push(k); k = 0; }
  }
  if (k) out.push(k);
  return out;
}

export class NonogramGame extends LogicGame {
  constructor(level, save) {
    super(level, save);
    const n = this.n;
    this.solution = [...level.solution].map(Number);
    this.cells = save?.board?.length === n * n ? [...save.board].map(Number) : new Array(n * n).fill(0);
    this.lines = [];
    for (let r = 0; r < n; r++) this.lines.push({ clue: level.rows[r], cells: [...Array(n).keys()].map((c) => r * n + c) });
    for (let c = 0; c < n; c++) this.lines.push({ clue: level.cols[c], cells: [...Array(n).keys()].map((r) => r * n + c) });
    this.total = this.solution.filter((v) => v === 1).length;
    this.paint = null;
  }

  snapshot() { return this.cells.slice(); }
  restore(s) { this.cells = s.slice(); }
  emptyBoard() { return new Array(this.n * this.n).fill(0); }
  encode() { return this.cells.join(""); }

  /** Sets one square (keyboard, VoiceOver). */
  set(i, v) {
    if (this.isWon || this.cells[i] === v) return false;
    const before = this.brokenLines();
    this.remember();
    this.cells[i] = v;
    this.moved(before);
    return true;
  }

  /**
   * Painting with a finger / mouse. `mode` is 1 (fill) or 2 (X). Pressing a square that already has that mark
   * clears it instead, and the drag then clears the same mark along the line. Otherwise the drag paints the empty
   * squares it passes. A drag stays in the row or column it started in. The whole gesture is one undo step.
   */
  beginPaint(i, mode) {
    if (this.isWon) return false;
    const from = this.cells[i];
    this.paint = { start: i, mode, target: from === mode ? 0 : mode, before: this.cells.slice(), broken: this.brokenLines(), axis: null };
    this.paintTo(i);
    return true;
  }

  /** The finger is over square i: every square from the start to i (along the row or column) gets painted. */
  paintTo(i) {
    const p = this.paint;
    if (!p) return false;
    const n = this.n, s = p.start;
    const sr = Math.floor(s / n), sc = s % n, r = Math.floor(i / n), c = i % n;
    if (!p.axis && i !== s) p.axis = Math.abs(r - sr) > Math.abs(c - sc) ? "col" : "row";
    const end = p.axis === "row" ? sr * n + c : p.axis === "col" ? r * n + sc : s;
    const step = p.axis === "row" ? Math.sign(c - sc) : Math.sign(r - sr) * n;
    const next = p.before.slice();
    for (let k = s; ; k += step) {
      const v = p.before[k];
      if (k === s) next[k] = p.target;
      else if (p.target === 0 ? v === p.mode : v === 0) next[k] = p.target;
      if (k === end || step === 0) break;
    }
    const changed = next.some((v, k) => v !== this.cells[k]);
    this.cells = next;
    return changed;
  }

  /** Ends the gesture. Returns true if the board changed (then it can be undone and may count a mistake). */
  endPaint() {
    const p = this.paint;
    this.paint = null;
    if (!p || p.before.every((v, k) => v === this.cells[k])) return false;
    this.history.push(p.before);
    if (this.history.length > 500) this.history.shift();
    this.moved(p.broken);
    return true;
  }

  /** Lines (rows 0..n-1, columns n..2n-1) whose clue can no longer fit. */
  brokenLines() {
    const out = new Set();
    this.lineStatus().forEach((s, L) => { if (s === "bad") out.add(L); });
    return out;
  }

  /** A mistake is a row or column that becomes impossible. Adding to a line that's already broken isn't another one. */
  moved(before) {
    this.started = true;
    for (const L of this.brokenLines()) if (!before.has(L)) { this.mistakes++; return true; }
    return false;
  }

  /** Per line (rows first, then columns): "bad" if its clue can't fit any more, "done" if its blocks match it. */
  lineStatus() {
    return this.lines.map(({ clue, cells }) => {
      const st = cells.map((i) => this.cells[i]);
      if (!lineFits(clue, st)) return "bad";
      const b = blocksOf(st);
      return b.length === clue.length && b.every((x, k) => x === clue[k]) ? "done" : "";
    });
  }

  /** Marked squares in lines whose clue can no longer fit. */
  conflicts() {
    const bad = new Set();
    this.lineStatus().forEach((s, L) => {
      if (s === "bad") for (const i of this.lines[L].cells) if (this.cells[i]) bad.add(i);
    });
    return bad;
  }

  get filled() { return this.cells.filter((v) => v === 1).length; }
  get isWon() { return this.cells.every((v, i) => (v === 1) === (this.solution[i] === 1)); }

  firstWrong() {
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] === 1 && !this.solution[i]) return { cells: [i], text: `The square at ${cellName(this.n, i)} shouldn't be filled.` };
    }
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] === 2 && this.solution[i]) return { cells: [i], text: `The ✕ at ${cellName(this.n, i)} is a mistake: that square is filled in the picture.` };
    }
    return null;
  }

  nextStep() {
    const steps = this.level.steps;
    for (let k = 0; k < steps.length; k++) {
      const todo = [...steps[k].fill.filter((i) => this.cells[i] !== 1), ...steps[k].cross.filter((i) => this.cells[i] !== 2)];
      if (todo.length) return { index: k, cells: todo, text: steps[k].text, tech: steps[k].tech };
    }
    return null;
  }

  applyStep(s) {
    const step = this.level.steps[s.index];
    for (const i of step.fill) this.cells[i] = 1;
    for (const i of step.cross) this.cells[i] = 2;
  }
}

export function makeGame(level, save) {
  if (level.game === "crowns") return new CrownsGame(level, save);
  if (level.game === "sunmoon") return new SunMoonGame(level, save);
  if (level.game === "nonogram") return new NonogramGame(level, save);
  return new PathGame(level, save);
}

// ---------- stats: solved levels and best clean times ----------
// stats = { done: { [levelId]: { game, difficulty, bestSeconds, hints, mistakes, solvedAt } },
//           bestClean: { ["<game>-<difficulty>"]: { bestSeconds, levelId } } }

export const emptyStats = () => ({ done: {}, bestClean: {} });
export const boardId = (game, difficulty) => `${game}-${difficulty}`;

/** Which of two runs is better: a clean run (no hints) beats one with hints, then the faster one. */
export function betterRun(a, b) {
  if (!b) return true;
  if ((a.hints === 0) !== (b.hints === 0)) return a.hints === 0;
  return a.bestSeconds < b.bestSeconds;
}

/** Records a win. Returns { stats, previous (best run on this level before), improvedClean }. */
export function recordWin(stats, game, now = Date.now()) {
  const { id, difficulty } = game.level;
  const g = game.level.game;
  const run = { game: g, difficulty, bestSeconds: Math.max(1, Math.round(game.seconds)), hints: game.hints, mistakes: game.mistakes, solvedAt: now };
  const out = { done: { ...stats.done }, bestClean: { ...stats.bestClean } };
  const previous = stats.done[id] ?? null;
  if (betterRun(run, previous)) out.done[id] = run;
  let improvedClean = false;
  const key = boardId(g, difficulty);
  if (game.hints === 0 && (!out.bestClean[key] || run.bestSeconds < out.bestClean[key].bestSeconds)) {
    out.bestClean[key] = { bestSeconds: run.bestSeconds, levelId: id };
    improvedClean = true;
  }
  return { stats: out, previous, improvedClean };
}

export function mergeStats(a, b) {
  const out = { done: { ...a.done }, bestClean: { ...a.bestClean } };
  for (const [id, r] of Object.entries(b?.done ?? {})) if (betterRun(r, out.done[id])) out.done[id] = r;
  for (const [k, r] of Object.entries(b?.bestClean ?? {})) {
    if (!out.bestClean[k] || r.bestSeconds < out.bestClean[k].bestSeconds) out.bestClean[k] = { bestSeconds: r.bestSeconds, levelId: r.levelId };
  }
  return out;
}

export function solvedCount(stats, game, difficulty) {
  return Object.entries(stats.done).filter(([, r]) => r.game === game && (!difficulty || r.difficulty === difficulty)).length;
}

/** Average best time over the solved levels of one game and difficulty (null if none). */
export function averageTime(stats, game, difficulty, exceptId) {
  const ts = Object.entries(stats.done).filter(([id, r]) => r.game === game && r.difficulty === difficulty && id !== exceptId).map(([, r]) => r.bestSeconds);
  return ts.length ? ts.reduce((a, b) => a + b, 0) / ts.length : null;
}

export function rankEntries(entries) {
  return entries
    .filter((e) => e && typeof e.name === "string" && Number.isFinite(e.bestSeconds) && e.bestSeconds > 0)
    .sort((a, b) => a.bestSeconds - b.bestSeconds || String(a.name).localeCompare(String(b.name)));
}

// ---------- end-of-game summary ----------

const diff = (s) => formatTime(Math.abs(Math.round(s))).replace(/^00:/, "0:").replace(/^0(\d:)/, "$1");

/**
 * Lines for the summary card, written from templates. `previous` = best run on this level before this win,
 * `average` = average time on this game + difficulty before this win.
 */
export function summaryLines(game, { previous, average }) {
  const level = game.level;
  const results = [];
  const t = Math.round(game.seconds);
  if (!previous) results.push("First time solving this level.");
  else if (t < previous.bestSeconds) results.push(`New personal best on this level, ${diff(previous.bestSeconds - t)} faster than before.`);
  else if (t === previous.bestSeconds) results.push("Exactly your best time on this level.");
  else results.push(`Your best on this level is still ${formatTime(previous.bestSeconds)}.`);
  if (average != null) {
    const d = LEVEL_DIFFICULTY_NAMES[level.difficulty];
    if (Math.abs(t - average) < 1) results.push(`Right on your ${d} average of ${formatTime(average)}.`);
    else results.push(`${diff(Math.abs(t - average))} ${t < average ? "faster" : "slower"} than your ${d} average (${formatTime(average)}).`);
  }
  const stuck = [];
  const names = TECHNIQUE_NAMES[level.game];
  const shown = new Set();
  for (const k of game.hintSteps) {
    if (shown.has(k)) continue;
    shown.add(k);
    if (k < 0) { stuck.push("One hint pointed out a mistake on the board."); continue; }
    const info = game.hintInfo(k);
    if (!info) continue;
    stuck.push(`You took a hint at ${info.where}: ${names[info.tech]?.toLowerCase() ?? "a logic step"}.`);
    if (stuck.length >= 2) break;
  }
  return { results, special: level.highlights.slice(0, 3), stuck };
}
