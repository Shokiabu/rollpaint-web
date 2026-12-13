// Checks the sync merge and leaderboard helpers. Run: node test/progress.test.mjs
import assert from "node:assert/strict";
import { mergeProgress, sameProgress, leaderboardStats, rankEntries, cleanName } from "../js/progress.js";

const device = { records: { 1: { stars: 3, bestTiles: 92, bestMoves: 31 }, 2: { stars: 1, bestTiles: 140, bestMoves: 40 } } };
const cloud = { records: { 1: { stars: 2, bestTiles: 100, bestMoves: 30 }, 3: { stars: 2, bestTiles: 80, bestMoves: 20 } } };

// Best of both per level; levels only on one side are kept.
const m = mergeProgress(device, cloud);
assert.deepEqual(m.records[1], { stars: 3, bestTiles: 92, bestMoves: 30 });
assert.deepEqual(m.records[2], device.records[2]);
assert.deepEqual(m.records[3], cloud.records[3]);
assert.ok(sameProgress(m, mergeProgress(cloud, device)), "merge order must not matter");
assert.ok(sameProgress(mergeProgress(m, m), m), "merging twice changes nothing");
assert.ok(!sameProgress(m, device));

// A missing cloud doc (new account) or junk data never loses device progress.
assert.ok(sameProgress(mergeProgress(device, null), device));
assert.ok(sameProgress(mergeProgress(device, { records: { 9: { stars: "3" }, 10: null } }), device));

assert.deepEqual(leaderboardStats(m), { stars: 3 + 1 + 2, levels: 3, tiles: 92 + 140 + 80 });
assert.deepEqual(leaderboardStats({ records: {} }), { stars: 0, levels: 0, tiles: 0 });

const ranked = rankEntries([
  { name: "b", stars: 10, levels: 4, tiles: 300 },
  { name: "a", stars: 12, levels: 5, tiles: 500 },
  { name: "c", stars: 10, levels: 4, tiles: 250 },
  { name: "d", stars: 10, levels: 5, tiles: 900 },
]);
assert.deepEqual(ranked.map((e) => e.name), ["a", "d", "c", "b"]);

assert.equal(cleanName("  Sho   ki  "), "Sho ki");
assert.equal(cleanName(""), null);
assert.equal(cleanName("   "), null);
assert.equal(cleanName("x".repeat(21)), null);
assert.equal(cleanName("x".repeat(20)), "x".repeat(20));

console.log("OK: progress merge and leaderboard helpers.");
