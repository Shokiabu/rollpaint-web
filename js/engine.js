// Pure game rules, no DOM. A direct port of the iOS RollpaintKit/Engine.swift, so both games behave identically.
// Grid: "#" = wall, "." = floor. Cells are {row, col}.

export const DIRS = {
  U: { dRow: -1, dCol: 0 },
  D: { dRow: 1, dCol: 0 },
  L: { dRow: 0, dCol: -1 },
  R: { dRow: 0, dCol: 1 },
};

export class Board {
  constructor(rows) {
    this.height = rows.length;
    this.width = rows.length ? rows[0].length : 0;
    this.floor = [];
    for (const row of rows) for (const ch of row) this.floor.push(ch === ".");
    this.floorCount = this.floor.filter(Boolean).length;
  }
  contains(r, c) { return r >= 0 && r < this.height && c >= 0 && c < this.width; }
  isFloor(r, c) { return this.contains(r, c) && this.floor[r * this.width + c]; }
  index(r, c) { return r * this.width + c; }
}

export class GameEngine {
  constructor(board, start) {
    if (!board.isFloor(start.row, start.col)) throw new Error("start must be a floor cell");
    this.board = board;
    this.start = { row: start.row, col: start.col };
    this.reset();
  }

  static fromLevel(level) {
    return new GameEngine(new Board(level.grid), { row: level.start[0], col: level.start[1] });
  }

  get isComplete() { return this.paintedCount === this.board.floorCount; }

  isPainted(r, c) { return this.board.contains(r, c) && this.painted[this.board.index(r, c)]; }

  /** Cells the ball would enter when swiping `dir` (empty if blocked). It slides until the next cell is a wall. */
  slidePath(dir) {
    const { dRow, dCol } = DIRS[dir];
    const path = [];
    let r = this.ball.row, c = this.ball.col;
    while (this.board.isFloor(r + dRow, c + dCol)) {
      r += dRow; c += dCol;
      path.push({ row: r, col: c });
    }
    return path;
  }

  /**
   * Applies a swipe. Returns null (and changes nothing, no move counted) if the ball can't move.
   * Every cell entered counts as a tile, including cells that were already painted.
   */
  swipe(dir) {
    if (!DIRS[dir]) return null;
    const path = this.slidePath(dir);
    if (path.length === 0) return null;
    const newlyPainted = path.map(({ row, col }) => {
      const i = this.board.index(row, col);
      if (this.painted[i]) return false;
      this.painted[i] = true;
      this.paintedCount += 1;
      return true;
    });
    const result = { direction: dir, from: this.ball, to: path[path.length - 1], path, newlyPainted };
    this.ball = result.to;
    this.moves += 1;
    this.tiles += path.length;
    return result;
  }

  reset() {
    this.ball = { ...this.start };
    this.moves = 0;
    this.tiles = 0;
    this.painted = new Array(this.board.width * this.board.height).fill(false);
    this.painted[this.board.index(this.start.row, this.start.col)] = true; // the start tile is painted, not counted
    this.paintedCount = 1;
  }

  /** Plays a "ULDR..." string; returns the results of the swipes that moved. */
  play(solution) {
    const results = [];
    for (const ch of solution) {
      const r = this.swipe(ch);
      if (r) results.push(r);
    }
    return results;
  }
}

/** 3 stars for optimal tiles, 2 within 25 %, 1 otherwise. */
export function stars(tiles, optimalTiles) {
  if (tiles <= optimalTiles) return 3;
  if (tiles * 4 <= optimalTiles * 5) return 2;
  return 1;
}

/** Saved progress: { records: { [levelId]: { stars, bestTiles, bestMoves } } }. */
export function isUnlocked(progress, id) {
  return id === 1 || progress.records[id - 1] != null;
}

export function recordWin(progress, levelId, tiles, moves, optimalTiles) {
  const s = stars(tiles, optimalTiles);
  const r = progress.records[levelId];
  progress.records[levelId] = r
    ? { stars: Math.max(r.stars, s), bestTiles: Math.min(r.bestTiles, tiles), bestMoves: Math.min(r.bestMoves, moves) }
    : { stars: s, bestTiles: tiles, bestMoves: moves };
  return progress;
}
