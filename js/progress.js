// Pure helpers for saved progress and leaderboard entries (no DOM, no Firebase), shared by the app and the tests.
// Progress: { records: { [levelId]: { stars, bestTiles, bestMoves } } }

export const NAME_MAX = 20;

/** Keeps the best result per level from both sides, so syncing never loses progress. */
export function mergeProgress(a, b) {
  const out = { records: {} };
  for (const src of [a?.records ?? {}, b?.records ?? {}]) {
    for (const [id, r] of Object.entries(src)) {
      if (!isValidRecord(r)) continue;
      const cur = out.records[id];
      out.records[id] = cur
        ? { stars: Math.max(cur.stars, r.stars), bestTiles: Math.min(cur.bestTiles, r.bestTiles), bestMoves: Math.min(cur.bestMoves, r.bestMoves) }
        : { stars: r.stars, bestTiles: r.bestTiles, bestMoves: r.bestMoves };
    }
  }
  return out;
}

function isValidRecord(r) {
  return r && [r.stars, r.bestTiles, r.bestMoves].every(Number.isInteger) && r.stars >= 1 && r.stars <= 3;
}

export function sameProgress(a, b) {
  const ka = Object.keys(a.records), kb = Object.keys(b.records);
  if (ka.length !== kb.length) return false;
  return ka.every((id) => {
    const x = a.records[id], y = b.records[id];
    return y && x.stars === y.stars && x.bestTiles === y.bestTiles && x.bestMoves === y.bestMoves;
  });
}

/** Public leaderboard numbers: total stars, levels finished, and total best tiles (lower breaks ties). */
export function leaderboardStats(progress) {
  const recs = Object.values(progress.records);
  return {
    stars: recs.reduce((n, r) => n + r.stars, 0),
    levels: recs.length,
    tiles: recs.reduce((n, r) => n + r.bestTiles, 0),
  };
}

/** Most stars first, then most levels, then fewest tiles. */
export function rankEntries(entries) {
  return [...entries].sort((a, b) => b.stars - a.stars || b.levels - a.levels || a.tiles - b.tiles || a.name.localeCompare(b.name));
}

/** Returns a cleaned display name, or null if it isn't usable. */
export function cleanName(name) {
  const n = String(name ?? "").replace(/\s+/g, " ").trim();
  return n.length >= 1 && n.length <= NAME_MAX ? n : null;
}
