// Path: exact solver (counts solutions, stops at a limit) and a human-style solver that records every step.
//
// A level: size n, dots = [cell of 1, cell of 2, ..., cell of K], walls = [[a, b], ...] (a < b, orthogonal neighbours).
// Rule: one path that starts at 1, visits the dots in order, ends at K, fills every cell exactly once, moves
// up/down/left/right and never crosses a wall.

export const TECHNIQUES = {
  "forced": { level: 1, name: "Only two ways" },
  "order": { level: 1, name: "Number order" },
  "dead-end": { level: 2, name: "Dead end" },
  "bridge": { level: 2, name: "Only way in" },
  "chain": { level: 3, name: "Look-ahead" },
};

const key = (a, b) => (a < b ? a * 1000 + b : b * 1000 + a);
export const cellName = (n, i) => `row ${Math.floor(i / n) + 1}, column ${(i % n) + 1}`;

export function area(n, cells) {
  // a rough name for where a group of cells sits
  let r = 0, c = 0;
  for (const i of cells) { r += Math.floor(i / n); c += i % n; }
  r /= cells.length; c /= cells.length;
  const v = r < n / 3 - 0.01 ? "top" : r > (2 * n) / 3 - 1 + 0.01 ? "bottom" : "";
  const h = c < n / 3 - 0.01 ? "left" : c > (2 * n) / 3 - 1 + 0.01 ? "right" : "";
  return v && h ? `${v}-${h} corner` : v || h ? `${v || h} edge` : "middle";
}

export function makeGrid(n, walls) {
  const wall = new Set(walls.map(([a, b]) => key(a, b)));
  const edges = [], inc = Array.from({ length: n * n }, () => []), adj = Array.from({ length: n * n }, () => []);
  for (let i = 0; i < n * n; i++) {
    const r = Math.floor(i / n), c = i % n;
    for (const j of [c < n - 1 ? i + 1 : -1, r < n - 1 ? i + n : -1]) {
      if (j < 0 || wall.has(key(i, j))) continue;
      const e = edges.length;
      edges.push([i, j]);
      inc[i].push(e); inc[j].push(e);
      adj[i].push(j); adj[j].push(i);
    }
  }
  return { n, edges, inc, adj, wall };
}

// Does a full path satisfy every rule?
export function isValidSolution(n, walls, dots, path) {
  if (path.length !== n * n || new Set(path).size !== n * n) return false;
  const G = makeGrid(n, walls);
  for (let i = 1; i < path.length; i++) if (!G.adj[path[i - 1]].includes(path[i])) return false;
  if (path[0] !== dots[0] || path[path.length - 1] !== dots[dots.length - 1]) return false;
  const order = path.filter((c) => dots.includes(c));
  return order.every((c, k) => c === dots[k]);
}

// ---------- exact solver ----------

export function countSolutions(n, walls, dots, limit = 2) {
  const { adj } = makeGrid(n, walls);
  const N = n * n, K = dots.length, final = dots[K - 1];
  const label = new Int16Array(N);
  dots.forEach((c, k) => { label[c] = k + 1; });
  const seen = new Uint8Array(N), path = [];
  let count = 0, first = null;
  const stack = new Int16Array(N);

  const ok = (head, visited) => {
    // every open cell other than the end needs two ways in/out (the head counts as one); the end needs one
    for (let u = 0; u < N; u++) {
      if (seen[u]) continue;
      let a = 0;
      for (const v of adj[u]) if (!seen[v] || v === head) a++;
      if (a < (u === final ? 1 : 2)) return false;
    }
    // every open cell must still be reachable from the head
    let top = 0, got = 0;
    const mark = new Uint8Array(N);
    stack[top++] = head; mark[head] = 1;
    while (top) {
      const u = stack[--top];
      for (const v of adj[u]) if (!seen[v] && !mark[v]) { mark[v] = 1; got++; stack[top++] = v; }
    }
    return got === N - visited;
  };

  const go = (cur, next, visited) => {
    if (count >= limit) return;
    if (visited === N) { if (cur === final) { count++; if (!first) first = path.slice(); } return; }
    for (const nb of adj[cur]) {
      if (seen[nb]) continue;
      if (label[nb] && label[nb] !== next) continue;
      if (nb === final && visited + 1 < N) continue;
      seen[nb] = 1; path.push(nb);
      if (ok(nb, visited + 1)) go(nb, label[nb] ? next + 1 : next, visited + 1);
      seen[nb] = 0; path.pop();
      if (count >= limit) return;
    }
  };
  seen[dots[0]] = 1; path.push(dots[0]);
  go(dots[0], 2, 1);
  return { count, solution: first };
}

// ---------- human-style solver ----------
// Works on the links between neighbouring cells: 0 unknown, 1 used by the path, -1 not used.

export function humanSolve(n, walls, dots, maxLevel = 3) {
  const G = makeGrid(n, walls);
  const N = n * n, E = G.edges.length, K = dots.length;
  const label = new Int16Array(N);
  dots.forEach((c, k) => { label[c] = k + 1; });
  const need = (c) => (c === dots[0] || c === dots[K - 1] ? 1 : 2);
  const st = new Int8Array(E);
  const steps = [];
  const lastWhy = new Array(N).fill(null);
  const name = (c) => (label[c] ? `dot ${label[c]}` : cellName(n, c));
  const Name = (c) => { const s = name(c); return s.charAt(0).toUpperCase() + s.slice(1); };
  const other = (e, c) => (G.edges[e][0] === c ? G.edges[e][1] : G.edges[e][0]);

  const degIn = (s, c) => { let k = 0; for (const e of G.inc[c]) if (s[e] === 1) k++; return k; };
  const degPos = (s, c) => { let k = 0; for (const e of G.inc[c]) if (s[e] !== -1) k++; return k; };

  // chain = the run of used links through a cell; returns its cells in order, starting from one end
  const chainFrom = (s, c) => {
    const seen = new Set([c]);
    const walk = (start) => {
      const out = [];
      let prev = -1, cur = start;
      for (;;) {
        let nxt = -1;
        for (const e of G.inc[cur]) if (s[e] === 1) { const o = other(e, cur); if (o !== prev && !seen.has(o)) { nxt = o; break; } }
        if (nxt < 0) return out;
        seen.add(nxt); out.push(nxt); prev = cur; cur = nxt;
      }
    };
    const a = walk(c), b = walk(c);
    return [...b.reverse(), c, ...a];
  };
  const labelsOk = (cells) => {
    const ls = cells.filter((c) => label[c]).map((c) => label[c]);
    if (ls.length < 2) return true;
    const dir = Math.sign(ls[1] - ls[0]);
    for (let i = 1; i < ls.length; i++) if (ls[i] - ls[i - 1] !== dir) return false;
    return true;
  };
  // why would joining a and b be wrong? "loop" | "order" | null
  const joinProblem = (s, a, b) => {
    const A = chainFrom(s, a);
    if (A.includes(b)) return "loop";
    const B = chainFrom(s, b);
    const merged = (A[A.length - 1] === a ? A : A.slice().reverse()).concat(B[0] === b ? B : B.slice().reverse());
    const hasStart = merged.includes(dots[0]), hasEnd = merged.includes(dots[K - 1]);
    if (hasStart && hasEnd && merged.length < N) return "loop";
    return labelsOk(merged) ? null : "order";
  };

  // a cell with too many or too few links; returns that cell, or -1
  const contradiction = (s) => {
    for (let c = 0; c < N; c++) {
      const i = degIn(s, c), p = degPos(s, c);
      if (i > need(c) || p < need(c)) return c;
    }
    return -1;
  };
  const connected = (s) => {
    const seen = new Uint8Array(N), q = [0];
    seen[0] = 1;
    let got = 1;
    while (q.length) {
      const u = q.pop();
      for (const e of G.inc[u]) if (s[e] !== -1) { const v = other(e, u); if (!seen[v]) { seen[v] = 1; got++; q.push(v); } }
    }
    return got === N;
  };

  // The simplest bookkeeping, done silently after every step: a full cell drops its other links; a link that
  // would close a loop (or join start and end too early) is dropped.
  const tidy = (s) => {
    let changed = true;
    while (changed) {
      changed = false;
      for (let c = 0; c < N; c++) {
        if (degIn(s, c) !== need(c)) continue;
        for (const e of G.inc[c]) if (s[e] === 0) { s[e] = -1; changed = true; }
      }
      for (let e = 0; e < E; e++) {
        if (s[e] !== 0) continue;
        if (joinProblem(s, ...G.edges[e]) === "loop") { s[e] = -1; changed = true; }
      }
    }
  };

  // forced moves on a copy, used by look-ahead; returns false on a contradiction (stuck cell in propagate.cell)
  const propagate = (s, rounds, checkConnected = true) => {
    propagate.cell = -1;
    for (let r = 0; r <= rounds; r++) {
      tidy(s);
      const bad = contradiction(s);
      if (bad >= 0) { propagate.cell = bad; return false; }
      if (checkConnected && !connected(s)) return false;
      if (r === rounds) return true;
      let moved = false;
      for (let c = 0; c < N && !moved; c++) {
        if (degIn(s, c) < need(c) && degPos(s, c) === need(c)) {
          for (const e of G.inc[c]) if (s[e] === 0) {
            if (joinProblem(s, ...G.edges[e])) { propagate.cell = c; return false; }
            s[e] = 1; moved = true;
          }
        }
      }
      if (!moved) return true;
    }
    return true;
  };

  const forced = () => {
    for (let c = 0; c < N; c++) {
      if (degIn(st, c) >= need(c) || degPos(st, c) !== need(c)) continue;
      const es = G.inc[c].filter((e) => st[e] === 0);
      const text = need(c) === 1
        ? `${Name(c)} has only one open side left, so the path ${c === dots[0] ? "leaves it" : "comes into it"} from ${name(other(es[0], c))}.`
        : es.length === 2
          ? `${Name(c)} has only two open sides left, so the path must pass through it from ${name(other(es[0], c))} to ${name(other(es[1], c))}.`
          : `${Name(c)} has only two open sides left, so the path must also use the link to ${name(other(es[0], c))}.`;
      return { tech: "forced", on: es, text, why: lastWhy[c] };
    }
    return null;
  };
  const order = () => {
    for (let e = 0; e < E; e++) {
      if (st[e] !== 0) continue;
      const [a, b] = G.edges[e];
      if (joinProblem(st, a, b) !== "order") continue;
      const la = chainFrom(st, a).filter((c) => label[c]).map((c) => label[c]);
      const lb = chainFrom(st, b).filter((c) => label[c]).map((c) => label[c]);
      const text = la.length && lb.length
        ? `The path can't go straight between ${name(a)} and ${name(b)}: that would link dot ${la[la.length - 1] ?? la[0]} to dot ${lb[0]} out of order.`
        : `The path can't go straight between ${name(a)} and ${name(b)}: the dots would come out of order.`;
      return { tech: "order", off: [e], text, cells: [a, b] };
    }
    return null;
  };
  // Short look-ahead: follow at most two rounds of forced moves and look only for a cell left with too few sides.
  const deadEnd = () => {
    for (let e = 0; e < E; e++) {
      if (st[e] !== 0) continue;
      const [a, b] = G.edges[e];
      const s1 = st.slice();
      if (!joinProblem(s1, a, b)) {
        s1[e] = 1;
        if (!propagate(s1, 2, false)) {
          const t = propagate.cell;
          return { tech: "dead-end", off: [e], cells: [a, b], trap: t,
            text: `Going straight between ${name(a)} and ${name(b)} would soon leave ${t < 0 || t === a || t === b ? "a cell nearby" : name(t)} as a dead end, so the path doesn't go that way.` };
        }
      }
      const s2 = st.slice();
      s2[e] = -1;
      if (!propagate(s2, 2, false)) {
        const t = propagate.cell;
        return { tech: "dead-end", on: [e], cells: [a, b], trap: t,
          text: `Without the step between ${name(a)} and ${name(b)}, ${t < 0 || t === a || t === b ? "a cell nearby" : name(t)} would soon become a dead end, so the path must take it.` };
      }
    }
    return null;
  };
  const bridge = () => {
    for (let e = 0; e < E; e++) {
      if (st[e] !== 0) continue;
      const s = st.slice();
      s[e] = -1;
      if (connected(s)) continue;
      // the side without cell a
      const [a, b] = G.edges[e];
      const seen = new Uint8Array(N), q = [b], side = [b];
      seen[b] = 1;
      while (q.length) {
        const u = q.pop();
        for (const f of G.inc[u]) if (s[f] !== -1) { const v = other(f, u); if (!seen[v]) { seen[v] = 1; side.push(v); q.push(v); } }
      }
      const small = side.length * 2 <= N ? side : [...Array(N).keys()].filter((c) => !seen[c]);
      const gate = side.length * 2 <= N ? [a, b] : [b, a];
      return { tech: "bridge", on: [e], cells: [a, b],
        text: `The ${area(n, small)} (${small.length} cells) can only be reached between ${name(gate[0])} and ${name(gate[1])}, so the path must go that way.` };
    }
    return null;
  };
  const chain = () => {
    for (let e = 0; e < E; e++) {
      if (st[e] !== 0) continue;
      const [a, b] = G.edges[e];
      const s1 = st.slice();
      if (!joinProblem(s1, a, b)) {
        s1[e] = 1;
        if (!propagate(s1, 12)) {
          return { tech: "chain", off: [e], cells: [a, b], text: `If the path went straight between ${name(a)} and ${name(b)}, a few forced moves later part of the grid would be cut off, so it doesn't.` };
        }
      }
      const s2 = st.slice();
      s2[e] = -1;
      if (!propagate(s2, 12)) {
        return { tech: "chain", on: [e], cells: [a, b], text: `If the path did not go straight between ${name(a)} and ${name(b)}, a few forced moves later some cell would be stuck, so it must.` };
      }
    }
    return null;
  };

  const tiers = [[forced, order], [bridge, deadEnd], [chain]];
  let stuck = false;
  tidy(st);
  for (;;) {
    let used = 0;
    for (let e = 0; e < E; e++) if (st[e] === 1) used++;
    if (used === N - 1) break;
    let step = null;
    for (let lv = 0; lv < Math.min(maxLevel, tiers.length) && !step; lv++) {
      for (const f of tiers[lv]) { step = f(); if (step) break; }
    }
    if (!step) { stuck = true; break; }
    step.level = TECHNIQUES[step.tech].level;
    if (step.on) for (const e of step.on) st[e] = 1;
    if (step.off) {
      for (const e of step.off) st[e] = -1;
      for (const c of step.cells) lastWhy[c] = step.text;
    }
    steps.push(step);
    tidy(st);
    if (contradiction(st) >= 0) { stuck = true; break; }
  }
  // read the path off the used links
  const path = [dots[0]];
  if (!stuck) {
    let prev = -1;
    while (path.length < N) {
      const cur = path[path.length - 1];
      const e = G.inc[cur].find((f) => st[f] === 1 && other(f, cur) !== prev);
      if (e === undefined) break;
      prev = cur;
      path.push(other(e, cur));
    }
  }
  const solved = !stuck && isValidSolution(n, walls, dots, path);
  return { solved, steps, path, edges: G.edges, level: steps.reduce((m, x) => Math.max(m, x.level), 0) };
}

// ---------- random path (backbite moves) ----------

export function randomPath(n, rng, moves = n * n * 60) {
  const N = n * n;
  const path = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) path.push(r * n + (r % 2 ? n - 1 - c : c));
  const pos = new Int16Array(N);
  path.forEach((c, i) => { pos[c] = i; });
  const nbs = (i) => {
    const r = Math.floor(i / n), c = i % n, out = [];
    if (r > 0) out.push(i - n);
    if (r < n - 1) out.push(i + n);
    if (c > 0) out.push(i - 1);
    if (c < n - 1) out.push(i + 1);
    return out;
  };
  const reverse = (i, j) => {
    while (i < j) {
      [path[i], path[j]] = [path[j], path[i]];
      pos[path[i]] = i; pos[path[j]] = j;
      i++; j--;
    }
  };
  for (let m = 0; m < moves; m++) {
    if (rng() < 0.5) {
      const end = path[N - 1];
      const opts = nbs(end).filter((x) => x !== path[N - 2]);
      const x = opts[Math.floor(rng() * opts.length)];
      reverse(pos[x] + 1, N - 1);
    } else {
      const end = path[0];
      const opts = nbs(end).filter((x) => x !== path[1]);
      const x = opts[Math.floor(rng() * opts.length)];
      reverse(0, pos[x] - 1);
    }
  }
  return path;
}
