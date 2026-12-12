// Replays every stored solution in levels.json through the web engine.
// Run: node test/replay-solutions.mjs   (or: npm test)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GameEngine, Board, stars, isUnlocked, recordWin } from "../js/engine.js";

const levels = JSON.parse(readFileSync(fileURLToPath(new URL("../levels.json", import.meta.url)), "utf8"));
let failures = 0;
const fail = (msg) => { failures++; console.error("FAIL " + msg); };

function replay(level, solution, label, wantTiles, wantMoves) {
  const e = GameEngine.fromLevel(level);
  for (const [i, ch] of [...solution].entries()) {
    if (!e.swipe(ch)) return fail(`level ${level.id} ${label}: step ${i + 1} (${ch}) was blocked`);
  }
  if (!e.isComplete) fail(`level ${level.id} ${label}: painted ${e.paintedCount}/${level.floorCount}`);
  if (e.board.floorCount !== level.floorCount) fail(`level ${level.id}: floorCount ${e.board.floorCount} != ${level.floorCount}`);
  if (e.tiles !== wantTiles) fail(`level ${level.id} ${label}: tiles ${e.tiles} != ${wantTiles}`);
  if (e.moves !== wantMoves) fail(`level ${level.id} ${label}: moves ${e.moves} != ${wantMoves}`);
}

for (const level of levels) {
  // The min-tiles solution must use exactly optimalTiles tiles; its move count is its own length.
  replay(level, level.optimalTilesSolution, "optimalTilesSolution", level.optimalTiles, level.optimalTilesSolution.length);
  // The min-moves solution must use exactly optimalMoves moves (and the tile count stored for it).
  replay(level, level.optimalMovesSolution, "optimalMovesSolution", level.optimalMovesTiles ?? level.optimalTiles, level.optimalMoves);
  // Nothing can beat the optimum: the min-moves path can't use fewer tiles, the min-tiles path can't use fewer moves.
  if ((level.optimalMovesTiles ?? level.optimalTiles) < level.optimalTiles) fail(`level ${level.id}: min-moves path uses fewer tiles than optimal`);
  if (level.optimalTilesSolution.length < level.optimalMoves) fail(`level ${level.id}: min-tiles path uses fewer moves than optimal`);
}

// Rule checks on a small board (the same cases as the iOS RulesTests).
{
  const b = new Board(["#######", "#.....#", "#.#...#", "#.....#", "#######"]);
  const e = new GameEngine(b, { row: 1, col: 1 });
  if (e.swipe("U") !== null || e.swipe("L") !== null || e.moves !== 0) fail("blocked swipes must not count as moves");
  const r = e.swipe("R");
  if (!r || e.ball.col !== 5 || e.tiles !== 4 || e.moves !== 1) fail("slide must stop right before the wall");
  e.swipe("L"); // back over painted tiles
  if (e.tiles !== 8 || e.paintedCount !== 5) fail("re-crossing painted tiles must count as tiles but not repaint");
  if (stars(10, 10) !== 3 || stars(12, 10) !== 2 || stars(13, 10) !== 1) fail("star thresholds");
  const p = { records: {} };
  if (!isUnlocked(p, 1) || isUnlocked(p, 2)) fail("only level 1 starts unlocked");
  recordWin(p, 1, 12, 5, 10);
  recordWin(p, 1, 10, 7, 10);
  if (!isUnlocked(p, 2) || p.records[1].stars !== 3 || p.records[1].bestTiles !== 10 || p.records[1].bestMoves !== 5) fail("recordWin keeps the best results");
}

if (failures) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log(`OK: all ${levels.length} levels, ${levels.length * 2} solutions replayed; tiles and moves match exactly.`);
