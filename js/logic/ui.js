// Crowns, Sun & Moon, Path and Nonogram screens: level select, game, summary card, leaderboard.
// Saving to localStorage and (when signed in) Firestore, the same way as Sudoku (js/sudoku/ui.js).
// Routes: #/<game>   #/<game>/play/<levelId>   #/<game>/leaderboard     (<game> = crowns | sunmoon | path | nonogram)
import {
  GAME_NAMES, LEVEL_DIFFICULTIES, LEVEL_DIFFICULTY_NAMES, LEVELS_PER_DIFFICULTY, REGION_COLORS,
  makeGame, formatTime, emptyStats, recordWin, mergeStats, solvedCount, averageTime, rankEntries, summaryLines,
  boardId, levelNumber, levelTitle, cellName,
} from "./games.js";

const STATS_KEY = "rollpaint.logic.stats.v1";
const SAVES_KEY = "rollpaint.logic.saves.v1";
const TAB_KEY = "rollpaint.logic.tabs.v1";
const $ = (id) => document.getElementById(id);
const SVG = "http://www.w3.org/2000/svg";

const INFO = {
  crowns: {
    tagline: "One crown in every row, column and colour.",
    rules: [
      "Place exactly one crown in every row, every column and every coloured region.",
      "Crowns never touch, not even diagonally.",
      "Tap once for an ✕ (no crown here), twice for a crown, again to clear. Drag across cells to mark ✕s.",
    ],
    keys: "Arrows move · Space cycles · X marks · C crown · Backspace clears",
    start: "Tap a cell for ✕, tap again for a crown. Drag to mark ✕s.",
  },
  sunmoon: {
    tagline: "Three suns and three moons in every line.",
    rules: [
      "Fill the grid with suns and moons: every row and column gets 3 of each.",
      "Never more than 2 of the same symbol next to each other, across or down.",
      "= between two cells means they're the same; × means they're different. Grey cells are given.",
      "Tap for a sun, again for a moon, again to clear.",
    ],
    keys: "Arrows move · Space cycles · S sun · M moon · Backspace clears",
    start: "Tap a cell for a sun, again for a moon.",
  },
  path: {
    tagline: "One line through every cell, numbers in order.",
    rules: [
      "Draw one line from 1 to the last number, passing the numbers in order.",
      "It must fill every cell exactly once, moving up, down, left or right, and never cross a wall.",
      "Drag to draw. Drag back over the line to erase it. Tap a cell on the line to cut it there.",
    ],
    keys: "Arrows draw · Backspace steps back",
    start: "Start at 1 and drag through every cell.",
  },
  nonogram: {
    tagline: "Fill the squares the numbers ask for. A picture appears.",
    rules: [
      "The numbers by each row and column are the lengths of its filled blocks, in order, with at least one empty square between blocks.",
      "Fill every square that belongs to a block. When the grid matches every clue, the hidden picture is done.",
      "Tap a square to fill it. Switch to ✕ to mark squares you know are empty. Drag to paint a whole run at once.",
    ],
    keys: "Arrows move · Space uses the current tool · F fill · X mark · M switches tool · Backspace clears",
    start: "Tap to fill a square, or drag along a row or column.",
  },
};

let ctx;                       // { cloud, showScreen, openAccount, getUser, nameOf }
const levelsBy = {};           // game → levels
let stats = load(STATS_KEY, emptyStats());
let saves = load(SAVES_KEY, {}); // { [levelId]: save + savedAt }
let tabs = load(TAB_KEY, {});    // last difficulty tab per game
let game = null;               // the game being played
let current = "crowns";        // which game's screens are showing
let paused = false;
let cursor = -1;               // keyboard cell (Crowns, Sun & Moon)
let hintCells = [], hintKind = "";
let messageText = "";
let lbDifficulty = {};
let cloudChain = Promise.resolve();
let cloudTimer = 0;
let lastLocalSave = 0;
let paintMode = 1;              // Nonogram tool: 1 fill, 2 X
let revealTimer = 0;            // Sun & Moon: shows broken rules a moment after the last move
const REVEAL_DELAY = 1000;
let shown = null;              // what's on the board now, to animate only changed cells
let gesture = null;

// ---------- storage ----------

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: keep in memory */ }
}
function setSync(text) { $("lp-sync").textContent = text; }

function cloudDo(task) {
  const u = ctx.getUser();
  if (!u) return Promise.resolve();
  cloudChain = cloudChain.then(() => task(u)).catch((e) => setSync("Not saved to your account: " + ctx.cloud.errorText(e)));
  return cloudChain;
}

/** Saves the level in progress on this device now, and to the account a moment later (or now with `flush`). */
function persist({ flush = false } = {}) {
  if (!game || game.isWon || !game.started) return;
  const id = game.level.id;
  saves[id] = { ...game.toSave(), savedAt: Date.now() };
  store(SAVES_KEY, saves);
  lastLocalSave = Date.now();
  clearTimeout(cloudTimer);
  const push = () => { const s = saves[id]; if (s) cloudDo((u) => ctx.cloud.pushLogicSave(u.uid, id, s)); };
  if (flush) push(); else cloudTimer = setTimeout(push, 2500);
}

function dropSave(id) {
  if (!saves[id]) return;
  delete saves[id];
  store(SAVES_KEY, saves);
  cloudDo((u) => ctx.cloud.pushLogicSave(u.uid, id, null));
}

async function loadLevels(g) {
  if (levelsBy[g]) return levelsBy[g];
  const res = await fetch(`${g}-levels.json`, { cache: "no-cache" });
  levelsBy[g] = (await res.json()).levels;
  return levelsBy[g];
}
const levelById = (id) => levelsBy[id.split("-")[0]]?.find((l) => l.id === id);

// ---------- sync with the account ----------

/** Combines this device's data with the account's, then uploads whatever the account is missing. */
export async function syncLogic() {
  const u = ctx.getUser();
  if (!u) return;
  setSync("Syncing with your account…");
  try {
    const remote = await ctx.cloud.pullLogic(u.uid);
    if (ctx.getUser() !== u) return;
    const merged = mergeStats(stats, remote.stats);
    const name = ctx.nameOf(u);
    const doneUp = {}, cleanUp = {};
    for (const [id, r] of Object.entries(merged.done)) {
      const theirs = remote.stats.done[id];
      if (!theirs || theirs.bestSeconds !== r.bestSeconds || theirs.hints !== r.hints) doneUp[id] = r;
    }
    for (const [b, r] of Object.entries(merged.bestClean)) {
      const theirs = remote.stats.bestClean[b];
      if (!theirs || r.bestSeconds < theirs.bestSeconds || theirs.name !== name) cleanUp[b] = r;
    }
    // In-progress levels: the newer save wins. A save for a level solved after it was saved is dropped.
    const playing = game && !game.isWon ? game.level.id : null;
    const stale = (s, id) => s && merged.done[id] && merged.done[id].solvedAt > (s.savedAt ?? 0);
    for (const id of new Set([...Object.keys(saves), ...Object.keys(remote.saves)])) {
      if (id === playing) { persist({ flush: true }); continue; }
      const mine = saves[id], theirs = remote.saves[id];
      if (stale(mine, id)) delete saves[id];
      if (stale(theirs, id)) { cloudDo((uu) => ctx.cloud.pushLogicSave(uu.uid, id, null)); continue; }
      const local = saves[id];
      if (theirs && (!local || theirs.savedAt > (local.savedAt ?? 0))) saves[id] = theirs;
      else if (local && (!theirs || local.savedAt > theirs.savedAt)) cloudDo((uu) => ctx.cloud.pushLogicSave(uu.uid, id, local));
    }
    stats = merged;
    store(STATS_KEY, stats);
    store(SAVES_KEY, saves);
    if (Object.keys(doneUp).length || Object.keys(cleanUp).length) {
      await cloudDo((uu) => ctx.cloud.pushLogicStats(uu.uid, doneUp, cleanUp, name));
    }
    await cloudChain;
    if (ctx.getUser() === u) setSync("✓ Games and times are saved to your account.");
    if (!$("lp-menu-screen").hidden) renderMenu();
  } catch (e) {
    if (ctx.getUser() === u) setSync("Couldn't sync: " + ctx.cloud.errorText(e));
  }
}

export function solvedSummary(g) {
  const n = solvedCount(stats, g);
  return n ? `${n}/${LEVEL_DIFFICULTIES.length * LEVELS_PER_DIFFICULTY} solved` : "";
}

// ---------- level select ----------

function renderMenu() {
  const g = current;
  const levels = levelsBy[g];
  const d = tabs[g] ?? "easy";
  $("lp-menu-title").textContent = GAME_NAMES[g];
  $("lp-menu-tagline").textContent = INFO[g].tagline;
  $("lp-menu-count").textContent = `${solvedCount(stats, g)}/${levels.length} solved`;
  $("lp-rules-list").replaceChildren(...[...INFO[g].rules, `Keyboard: ${INFO[g].keys} · H hint · Ctrl/⌘+Z undo · P pause`]
    .map((t) => { const li = document.createElement("li"); li.textContent = t; return li; }));
  const tabBox = $("lp-tabs");
  tabBox.replaceChildren(...LEVEL_DIFFICULTIES.map((k) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = k === d ? "on" : "";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(k === d));
    const n = solvedCount(stats, g, k);
    b.textContent = `${LEVEL_DIFFICULTY_NAMES[k]}${n ? ` · ${n}` : ""}`;
    b.onclick = () => { tabs[g] = k; store(TAB_KEY, tabs); renderMenu(); };
    return b;
  }));
  const grid = $("lp-level-grid");
  grid.replaceChildren(...levels.filter((l) => l.difficulty === d).map((l) => {
    const rec = stats.done[l.id];
    const save = saves[l.id];
    const t = document.createElement("button");
    t.className = "lp-tile" + (rec ? " done" : "") + (save ? " playing" : "");
    t.innerHTML = `<span class="num"></span><span class="best"></span>`;
    t.querySelector(".num").textContent = levelNumber(l.id);
    t.querySelector(".best").textContent = rec ? formatTime(rec.bestSeconds) + (rec.hints ? "*" : "") : save ? "▶ " + formatTime(save.seconds) : `${l.size}×${l.size}`;
    t.setAttribute("aria-label", `${levelTitle(l)}${rec ? `, solved, best ${formatTime(rec.bestSeconds)}${rec.hints ? " with hints" : ""}` : save ? ", in progress" : ""}`);
    t.onclick = () => { location.hash = `#/${g}/play/${l.id}`; };
    return t;
  }));
  if (!ctx.getUser()) setSync("Games are saved on this device. Sign in to keep them in your account and get on the leaderboard. * = solved with hints.");
}

// ---------- game: board ----------

const CROWN_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 17.5h17l1.2-10.2-5.4 4.1L12 4.2 7.7 11.4 2.3 7.3z"/><rect x="3.5" y="18.8" width="17" height="2.2" rx="1"/></svg>`;
const X_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>`;
const SUN_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5.2"/><path d="M12 2.2v2.6M12 19.2v2.6M2.2 12h2.6M19.2 12h2.6M5.1 5.1l1.8 1.8M17.1 17.1l1.8 1.8M5.1 18.9l1.8-1.8M17.1 6.9l1.8-1.8"/></svg>`;
const MOON_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 3.2a8.8 8.8 0 1 0 5.3 14.6A7.4 7.4 0 0 1 15.5 3.2z"/></svg>`;

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.append(e);
  return e;
}

function buildBoard() {
  const g = game, n = g.n;
  const board = $("lp-board");
  board.className = `lp-board lp-${g.level.game}`;
  board.style.setProperty("--n", n);
  board.replaceChildren();
  buildClues();
  for (let i = 0; i < n * n; i++) {
    const c = document.createElement("div");
    c.className = "lp-cell";
    c.setAttribute("role", "gridcell");
    c.style.setProperty("--d", `${(Math.floor(i / n) + (i % n)) * 35}ms`);
    if (g.level.game === "crowns") c.style.background = REGION_COLORS[g.region[i]][1];
    c.innerHTML = `<span class="lp-v"></span>`;
    board.append(c);
  }
  const svg = el("svg", { class: "lp-overlay", viewBox: `0 0 ${n} ${n}`, "aria-hidden": "true" });
  board.append(svg);
  // thin grid lines
  let thin = "";
  for (let k = 1; k < n; k++) thin += `M${k} 0V${n}M0 ${k}H${n}`;
  el("path", { d: thin, class: "lp-grid" }, svg);
  if (g.level.game === "crowns") {
    let thick = "";
    for (let i = 0; i < n * n; i++) {
      const r = Math.floor(i / n), c = i % n;
      if (c < n - 1 && g.region[i] !== g.region[i + 1]) thick += `M${c + 1} ${r}V${r + 1}`;
      if (r < n - 1 && g.region[i] !== g.region[i + n]) thick += `M${c} ${r + 1}H${c + 1}`;
    }
    el("path", { d: thick, class: "lp-regions" }, svg);
  }
  if (g.level.game === "sunmoon") {
    const signs = el("g", { class: "lp-signs" }, svg);
    g.level.signs.forEach(([a, b, t]) => {
      const x = ((a % n) + (b % n)) / 2 + 0.5, y = (Math.floor(a / n) + Math.floor(b / n)) / 2 + 0.5;
      const s = el("g", { class: "lp-sign", transform: `translate(${x} ${y})` }, signs);
      el("circle", { r: 0.19 }, s);
      el("path", { d: t === "=" ? "M-0.09 -0.045H0.09M-0.09 0.045H0.09" : "M-0.07 -0.07L0.07 0.07M0.07 -0.07L-0.07 0.07" }, s);
    });
  }
  if (g.level.game === "nonogram" && n % 5 === 0 && n > 5) {
    let five = "";
    for (let k = 5; k < n; k += 5) five += `M${k} 0V${n}M0 ${k}H${n}`;
    el("path", { d: five, class: "lp-five" }, svg);
  }
  if (g.level.game === "path") {
    el("path", { class: "lp-trail", d: "" }, svg);
    let walls = "";
    for (const [a, b] of g.level.walls) {
      const r = Math.floor(a / n), c = a % n;
      walls += b - a === 1 ? `M${c + 1} ${r}V${r + 1}` : `M${c} ${r + 1}H${c + 1}`;
    }
    el("path", { d: walls, class: "lp-walls" }, svg);
    const dots = el("g", { class: "lp-dots" }, svg);
    g.level.dots.forEach((cell, k) => {
      const d = el("g", { class: "lp-dot", transform: `translate(${(cell % n) + 0.5} ${Math.floor(cell / n) + 0.5})` }, dots);
      el("circle", { r: 0.33 }, d);
      const t = el("text", { y: 0.02, "dominant-baseline": "central", "text-anchor": "middle" }, d);
      t.textContent = k + 1;
    });
    el("circle", { class: "lp-head", r: 0.16, cx: -5, cy: -5 }, svg);
  }
  shown = null;
}

/** Nonogram: the clue numbers above the columns and left of the rows (outside the board, in the same wrap). */
function buildClues() {
  const wrap = $("lp-board-wrap");
  wrap.querySelectorAll(".lp-clues").forEach((e) => e.remove());
  const g = game;
  wrap.classList.toggle("nono", g.level.game === "nonogram");
  if (g.level.game !== "nonogram") return;
  const { rows, cols } = g.level;
  const longest = (cs) => Math.max(1, ...cs.map((c) => c.length || 1));
  // room for the clues, in board squares: about 0.62 of a square per number
  wrap.style.setProperty("--k", (longest(rows) * 0.62 + 0.3).toFixed(2));
  wrap.style.setProperty("--m", (longest(cols) * 0.62 + 0.3).toFixed(2));
  wrap.style.setProperty("--n", g.n);
  const strip = (cls, clues, label) => {
    const box = document.createElement("div");
    box.className = `lp-clues ${cls}`;
    box.setAttribute("aria-hidden", "true");
    clues.forEach((clue) => {
      const line = document.createElement("div");
      line.className = "lp-clue";
      for (const x of clue.length ? clue : [0]) {
        const b = document.createElement("b");
        b.textContent = x;
        line.append(b);
      }
      box.append(line);
    });
    box.dataset.label = label;
    wrap.append(box);
  };
  strip("lp-clues-top", cols, "columns");
  strip("lp-clues-left", rows, "rows");
}

function cellLabel(i) {
  const g = game;
  const where = cellName(g.n, i).replace(/^r/, "R");
  if (g.level.game === "crowns") return `${where}, ${REGION_COLORS[g.region[i]][0]} region, ${["empty", "marked no crown", "crown"][g.cells[i]]}`;
  if (g.level.game === "sunmoon") return `${where}, ${["empty", "sun", "moon"][g.cells[i]]}${g.isGiven(i) ? ", given" : ""}`;
  if (g.level.game === "nonogram") {
    const r = Math.floor(i / g.n), c = i % g.n, t = (cl) => (cl.length ? cl.join(" ") : "0");
    return `${where}, ${["empty", "filled", "marked empty"][g.cells[i]]}, row clue ${t(g.level.rows[r])}, column clue ${t(g.level.cols[c])}`;
  }
  const k = g.path.indexOf(i);
  return `${where}${g.label[i] ? `, number ${g.label[i]}` : ""}${k >= 0 ? `, path step ${k + 1}` : ""}`;
}

function render() {
  if (!game) return;
  const g = game, n = g.n;
  const cells = $("lp-board").children;
  const kind = g.level.game;
  const bad = kind === "sunmoon" ? g.shownConflicts() : g.conflicts();
  const now = kind === "path" ? null : g.cells.slice();
  const onPath = kind === "path" ? new Set(g.path) : null;
  for (let i = 0; i < n * n; i++) {
    const c = cells[i];
    c.classList.toggle("bad", bad.has(i));
    c.classList.toggle("cur", i === cursor);
    c.classList.toggle("hint", hintCells.includes(i) && hintKind === "step");
    c.classList.toggle("hint-wrong", hintCells.includes(i) && hintKind === "wrong");
    if (kind === "path") {
      c.classList.toggle("on", onPath.has(i));
    } else {
      const v = now[i];
      if (!shown || shown[i] !== v) {
        const span = c.firstChild;
        span.innerHTML = kind === "crowns" ? ["", X_SVG, CROWN_SVG][v] : kind === "nonogram" ? ["", "", X_SVG][v] : ["", SUN_SVG, MOON_SVG][v];
        span.className = "lp-v" + (kind === "crowns" ? ["", " x", " crown"][v] : kind === "nonogram" ? ["", " fill", " x"][v] : ["", " sun", " moon"][v]);
        if (shown && v) { span.classList.remove("pop"); void span.offsetWidth; span.classList.add("pop"); }
      }
      if (kind === "sunmoon") c.classList.toggle("given", g.isGiven(i));
      if (kind === "nonogram") c.classList.toggle("filled", v === 1);
    }
    c.setAttribute("aria-label", cellLabel(i));
  }
  shown = now;
  if (kind === "sunmoon") {
    const broken = g.shownBrokenSigns();
    [...$("lp-board").querySelectorAll(".lp-sign")].forEach((s, k) => s.classList.toggle("bad", broken[k]));
  }
  if (kind === "nonogram") {
    const st = g.lineStatus(), n2 = g.n;
    const wrap = $("lp-board-wrap");
    [...wrap.querySelectorAll(".lp-clues-left .lp-clue")].forEach((e, r) => { e.classList.toggle("done", st[r] === "done"); e.classList.toggle("bad", st[r] === "bad"); e.classList.toggle("cur", cursor >= 0 && Math.floor(cursor / n2) === r); });
    [...wrap.querySelectorAll(".lp-clues-top .lp-clue")].forEach((e, c) => { e.classList.toggle("done", st[n2 + c] === "done"); e.classList.toggle("bad", st[n2 + c] === "bad"); e.classList.toggle("cur", cursor >= 0 && cursor % n2 === c); });
    wrap.classList.toggle("hide", paused);
  }
  if (kind === "path") {
    const svg = $("lp-board").querySelector(".lp-overlay");
    const pts = g.path.map((c) => `${(c % n) + 0.5} ${Math.floor(c / n) + 0.5}`);
    svg.querySelector(".lp-trail").setAttribute("d", pts.length ? "M" + pts.join("L") : "");
    const head = svg.querySelector(".lp-head");
    if (g.path.length && !g.label[g.head]) { head.setAttribute("cx", (g.head % n) + 0.5); head.setAttribute("cy", Math.floor(g.head / n) + 0.5); }
    else { head.setAttribute("cx", -5); head.setAttribute("cy", -5); }
    const reached = g.reached;
    [...svg.querySelectorAll(".lp-dot")].forEach((d, k) => {
      d.classList.toggle("reached", k < reached);
      d.classList.toggle("bad", bad.has(g.level.dots[k]));
    });
  }
  $("lp-time").textContent = formatTime(g.seconds);
  $("lp-hints").textContent = g.hints;
  $("lp-mistakes").textContent = g.mistakes;
  $("lp-mistakes").classList.toggle("bad", g.mistakes > 0);
  $("lp-hint-count").textContent = g.hints ? `· ${g.hints}` : "";
  $("lp-undo").disabled = !g.canUndo;
  const modeBtn = $("lp-mode");
  modeBtn.hidden = kind !== "nonogram";
  $("lp-tools").classList.toggle("four", kind === "nonogram");
  if (kind === "nonogram") {
    modeBtn.disabled = g.isWon;
    modeBtn.setAttribute("aria-pressed", String(paintMode === 2));
    modeBtn.classList.toggle("x-mode", paintMode === 2);
    $("lp-mode-state").textContent = paintMode === 1 ? "Fill" : "✕";
  }
  for (const id of ["lp-hint", "lp-restart", "lp-pause"]) $(id).disabled = g.isWon;
  $("lp-paused").hidden = !paused;
  $("lp-board").classList.toggle("hide", paused);
  $("lp-message").textContent = messageText || statusText();
  $("lp-message").classList.toggle("hinting", !!messageText);
}

/** The line under the board when no hint is showing. */
function statusText() {
  const g = game;
  if (g.isWon) return "Solved!";
  const kind = g.level.game;
  if (!g.started) return INFO[kind].start;
  if (kind === "path") {
    if (g.isFullButWrong) return "Every cell is covered, but the numbers aren't in order. Cut the line and try again.";
    if (g.path.length && g.head === g.level.dots[g.level.dots.length - 1] && g.path.length < g.n * g.n) return `The line has to cover every cell before it reaches ${g.level.dots.length}.`;
    return `${g.path.length}/${g.n * g.n} cells · numbers ${g.reached}/${g.level.dots.length}`;
  }
  if (kind === "crowns") return `${g.crowns().length}/${g.n} crowns`;
  if (kind === "nonogram") return `${g.filled}/${g.total} squares filled · tool: ${paintMode === 1 ? "fill" : "✕"}`;
  return `${g.filled}/36 cells`;
}

function clearHint() { hintCells = []; hintKind = ""; messageText = ""; }

// ---------- game: input ----------

function cellAt(e) {
  const r = $("lp-board").getBoundingClientRect(), n = game.n;
  const c = Math.floor(((e.clientX - r.left) / r.width) * n), row = Math.floor(((e.clientY - r.top) / r.height) * n);
  return c < 0 || row < 0 || c >= n || row >= n ? -1 : row * n + c;
}

function haptic() { navigator.vibrate?.(8); }

function afterMove({ feedback = true } = {}) {
  if (!game) return;
  if (feedback) haptic();
  if (game.isWon) { clearTimeout(revealTimer); return win(); }
  if (game.level.game === "sunmoon") {
    clearTimeout(revealTimer);
    revealTimer = setTimeout(revealNow, REVEAL_DELAY);
  }
  persist();
  render();
}

/** Sun & Moon: turn new broken rules red (and count the mistake) once the player has had a moment. */
function revealNow() {
  clearTimeout(revealTimer);
  if (!game || game.level.game !== "sunmoon" || game.isWon) return;
  if (game.reveal()) navigator.vibrate?.([12, 60, 12]);
  persist();
  render();
}

function setupBoardInput() {
  const board = $("lp-board");
  board.addEventListener("pointerdown", (e) => {
    if (!game || paused || game.isWon || e.button > 0) return;
    const i = cellAt(e);
    if (i < 0) return;
    e.preventDefault();
    board.setPointerCapture?.(e.pointerId);
    gesture = { id: e.pointerId, start: i, last: i, dragging: false };
    cursor = -1;
    if (game.level.game === "path") {
      clearHint();
      game.beginGesture();
      if (!game.press(i) && !game.path.length) { messageText = "Start the line at 1."; }
      render();
    }
    if (game.level.game === "nonogram") {
      clearHint();
      game.beginPaint(i, paintMode);
      haptic();
      render();
    }
  });
  board.addEventListener("pointermove", (e) => {
    if (!gesture || e.pointerId !== gesture.id || !game) return;
    const i = cellAt(e);
    if (i < 0 || i === gesture.last) return;
    gesture.last = i;
    const kind = game.level.game;
    if (kind === "path") {
      if (game.drag(i)) { haptic(); render(); }
    } else if (kind === "nonogram") {
      if (game.paintTo(i)) { haptic(); render(); }
    } else if (kind === "crowns") {
      if (!gesture.dragging) {
        gesture.dragging = true;
        clearHint();
        game.beginDrag();
        game.mark(gesture.start);
      }
      game.mark(i);
      render();
    }
  });
  const end = (e) => {
    if (!gesture || e.pointerId !== gesture.id || !game) return;
    const gs = gesture;
    gesture = null;
    const kind = game.level.game;
    if (kind === "path") {
      if (game.endGesture()) afterMove({ feedback: false }); else render();
    } else if (kind === "nonogram") {
      if (game.endPaint()) afterMove({ feedback: false }); else render();
    } else if (kind === "crowns") {
      if (gs.dragging) { game.endDrag(); afterMove(); }
      else if (game.tap(gs.start) !== null) { clearHint(); afterMove(); }
    } else if (gs.start === gs.last && game.tap(gs.start) !== null) { clearHint(); afterMove(); }
  };
  board.addEventListener("pointerup", end);
  board.addEventListener("pointercancel", end);
}

function doHint() {
  if (!game || paused || game.isWon) return;
  const h = game.hint();
  if (!h) return;
  hintCells = h.cells;
  hintKind = h.kind;
  messageText = (h.kind === "wrong" ? "Mistake: " : "Hint: ") + h.text;
  cursor = -1;
  afterMove();
}

/** Nonogram: switch between filling squares and marking them ✕. */
function toggleMode() {
  if (!game || game.level.game !== "nonogram" || game.isWon) return;
  paintMode = paintMode === 1 ? 2 : 1;
  haptic();
  render();
}

function doUndo() { if (game?.undo()) { clearHint(); syncReveal(); afterMove({ feedback: false }); } }
function doRestart() { if (game?.restart()) { clearHint(); syncReveal(); messageText = "Board cleared. The clock keeps running (Undo brings it back)."; afterMove(); } }
/** Undo / Restart in Sun & Moon: no waiting and no mistake for what they bring back. */
function syncReveal() { if (game?.level.game === "sunmoon") { clearTimeout(revealTimer); game.syncRevealed(); } }

// ---------- game: start, win ----------

function startLevel(level) {
  const save = saves[level.id];
  game = makeGame(level, save);
  current = level.game;
  paused = false;
  paintMode = 1;
  cursor = -1;
  clearHint();
  if (save) messageText = `Welcome back: ${formatTime(save.seconds)} on the clock.`;
  $("lp-title").textContent = GAME_NAMES[level.game];
  $("lp-badge").textContent = `${LEVEL_DIFFICULTY_NAMES[level.difficulty].toUpperCase()} ${levelNumber(level.id)}`;
  $("lp-badge").dataset.d = level.difficulty;
  document.title = `${GAME_NAMES[level.game]} · ${levelTitle(level)}`;
  $("lp-win").hidden = true;
  buildBoard();
  $("lp-board").classList.remove("won");
  render();
}

function nextLevelOf(level) {
  const ls = levelsBy[level.game];
  const k = ls.findIndex((l) => l.id === level.id);
  for (let j = k + 1; j < ls.length; j++) if (!stats.done[ls[j].id]) return ls[j];
  return ls[k + 1] ?? null;
}

function win() {
  clearTimeout(cloudTimer);
  const g = game, level = g.level;
  const average = averageTime(stats, level.game, level.difficulty, level.id);
  const res = recordWin(stats, g);
  stats = res.stats;
  store(STATS_KEY, stats);
  const hadSave = !!saves[level.id];
  delete saves[level.id];
  store(SAVES_KEY, saves);
  const user = ctx.getUser();
  const b = boardId(level.game, level.difficulty);
  if (hadSave) cloudDo((u) => ctx.cloud.pushLogicSave(u.uid, level.id, null));
  cloudDo((u) => ctx.cloud.pushLogicStats(u.uid, { [level.id]: stats.done[level.id] }, res.improvedClean ? { [b]: stats.bestClean[b] } : {}, ctx.nameOf(u)));

  clearHint();
  render();
  $("lp-board").classList.add("won");
  navigator.vibrate?.([10, 60, 14]);

  const sum = summaryLines(g, { previous: res.previous, average });
  $("lp-w-title").textContent = `${levelTitle(level)} solved!`;
  $("lp-w-time").textContent = formatTime(g.seconds);
  $("lp-w-hints").textContent = g.hints;
  $("lp-w-mistakes").textContent = g.mistakes;
  const board = [];
  const d = LEVEL_DIFFICULTY_NAMES[level.difficulty];
  if (g.hints) board.push("Solved with hints, so this one doesn't go on the leaderboard.");
  else if (res.improvedClean) board.push(user ? `New best clean ${d} time. It's on the leaderboard!` : `New best clean ${d} time! Sign in to put your times on the leaderboard.`);
  else if (stats.bestClean[b]) board.push(`Your best clean ${d} time is ${formatTime(stats.bestClean[b].bestSeconds)}.`);
  const fill = (id, lines) => $(id).replaceChildren(...lines.map((t) => { const li = document.createElement("li"); li.textContent = t; return li; }));
  fill("lp-w-results", [...sum.results, ...board]);
  fill("lp-w-special", sum.special);
  fill("lp-w-stuck", sum.stuck);
  const next = nextLevelOf(level);
  $("lp-win-next").textContent = next ? "Next level" : "Levels";
  $("lp-win-next").onclick = () => { location.hash = next ? `#/${level.game}/play/${next.id}` : `#/${level.game}`; };
  // Nonogram: leave the finished picture on screen a little longer before the card covers it.
  const delay = 500 + 35 * 2 * g.n + (level.game === "nonogram" ? 1300 : 0);
  setTimeout(() => { if (game === g) $("lp-win").hidden = false; }, delay);
}

function setPaused(p) {
  if (!game || game.isWon || !game.started) p = false;
  paused = p;
  if (p) persist({ flush: true });
  render();
}

/** One second passed: count it only while the game is on screen, visible and running. */
function tick() {
  if (!game || $("lp-game-screen").hidden || paused || document.hidden || !$("account").hidden) return;
  if (!game.tick(1)) return;
  $("lp-time").textContent = formatTime(game.seconds);
  if (Date.now() - lastLocalSave > 10_000) persist();
}

// ---------- keyboard ----------

function onKey(e) {
  if (!game || $("lp-game-screen").hidden || !$("account").hidden || !$("lp-win").hidden) return;
  if (e.target instanceof HTMLInputElement) return;
  const k = e.key;
  if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === "z") { e.preventDefault(); doUndo(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (k === "Escape") { location.hash = `#/${current}`; return; }
  if (k === "p" || k === "P") { setPaused(!paused); return; }
  if (paused) { if (k === " " || k === "Enter") { e.preventDefault(); setPaused(false); } return; }
  if (k === "h" || k === "H") { doHint(); return; }
  const n = game.n;
  const dirs = { ArrowUp: -n, ArrowDown: n, ArrowLeft: -1, ArrowRight: 1 };
  const kind = game.level.game;
  if (kind === "path") {
    if (k in dirs) {
      e.preventDefault();
      clearHint();
      if (!game.path.length) { game.stepToward(game.level.dots[0]); afterMove(); return; }
      const h = game.head, t = h + dirs[k];
      if ((k === "ArrowLeft" && h % n === 0) || (k === "ArrowRight" && h % n === n - 1) || t < 0 || t >= n * n) return;
      if (game.stepToward(t)) afterMove();
    } else if (k === "Backspace" || k === "Delete") {
      e.preventDefault();
      if (game.path.length >= 2) { clearHint(); game.stepToward(game.path[game.path.length - 2]); afterMove({ feedback: false }); }
    }
    return;
  }
  if (k in dirs) {
    e.preventDefault();
    if (cursor < 0) cursor = Math.floor(n / 2) * n + Math.floor(n / 2);
    else {
      const r = Math.floor(cursor / n), c = cursor % n;
      const nr = (r + (k === "ArrowUp" ? n - 1 : k === "ArrowDown" ? 1 : 0)) % n;
      const nc = (c + (k === "ArrowLeft" ? n - 1 : k === "ArrowRight" ? 1 : 0)) % n;
      cursor = nr * n + nc;
    }
    render();
    return;
  }
  if (kind === "nonogram" && (k === "m" || k === "M")) { toggleMode(); return; }
  if (cursor < 0) return;
  let changed = false;
  if (kind === "nonogram") {
    const v = game.cells[cursor];
    if (k === " " || k === "Enter") { e.preventDefault(); changed = game.set(cursor, v === paintMode ? 0 : paintMode); }
    else if (k === "f" || k === "F" || k === "1") changed = game.set(cursor, v === 1 ? 0 : 1);
    else if (k === "x" || k === "X" || k === "2") changed = game.set(cursor, v === 2 ? 0 : 2);
    else if (k === "Backspace" || k === "Delete") { e.preventDefault(); changed = game.set(cursor, 0); }
    if (changed) { clearHint(); afterMove(); }
    return;
  }
  if (k === " " || k === "Enter") { e.preventDefault(); changed = game.tap(cursor) !== null; }
  else if (k === "Backspace" || k === "Delete") { e.preventDefault(); changed = kind === "crowns" ? game.set(cursor, 0) : game.setValue(cursor, 0); }
  else if (kind === "crowns" && (k === "x" || k === "X")) changed = game.set(cursor, game.cells[cursor] === 1 ? 0 : 1);
  else if (kind === "crowns" && (k === "c" || k === "C")) changed = game.set(cursor, game.cells[cursor] === 2 ? 0 : 2);
  else if (kind === "sunmoon" && (k === "s" || k === "S" || k === "1")) changed = game.setValue(cursor, 1);
  else if (kind === "sunmoon" && (k === "m" || k === "M" || k === "2")) changed = game.setValue(cursor, 2);
  if (changed) { clearHint(); afterMove(); }
}

// ---------- leaderboard ----------

let lbRequest = 0;
async function renderLeaderboard() {
  const g = current;
  const d = lbDifficulty[g] ?? tabs[g] ?? "easy";
  $("lp-lb-title").textContent = `${GAME_NAMES[g]} leaderboard`;
  const tabBox = $("lp-lb-tabs");
  tabBox.replaceChildren(...LEVEL_DIFFICULTIES.map((k) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = LEVEL_DIFFICULTY_NAMES[k];
    b.className = k === d ? "on" : "";
    b.onclick = () => { lbDifficulty[g] = k; renderLeaderboard(); };
    return b;
  }));
  const list = $("lp-lb-list");
  const message = (text) => {
    const li = document.createElement("li");
    li.className = "lb-message";
    li.textContent = text;
    list.replaceChildren(li);
  };
  const user = ctx.getUser();
  $("lp-lb-hint").textContent = "Fastest clean solves (no hints) of any level at this difficulty." + (user ? "" : " Sign in to put your name on the board.");
  message("Loading…");
  const req = ++lbRequest;
  try {
    const entries = rankEntries(await ctx.cloud.fetchLogicLeaderboard(boardId(g, d), 100));
    if (req !== lbRequest) return;
    if (!entries.length) return message(`No ${LEVEL_DIFFICULTY_NAMES[d]} times yet. Solve one without hints while signed in to be first!`);
    list.replaceChildren(...entries.map((e, i) => {
      const li = document.createElement("li");
      li.className = "lb-row" + (user && e.uid === user.uid ? " me" : "");
      for (const [cls, text] of [
        ["lb-rank", String(i + 1)],
        ["lb-name", e.name],
        ["lb-levels", e.levelId ? `#${levelNumber(e.levelId)}` : ""],
        ["lb-stars sd-lb-time", formatTime(e.bestSeconds)],
      ]) {
        const span = document.createElement("span");
        span.className = cls;
        span.textContent = text;
        li.append(span);
      }
      return li;
    }));
  } catch (e) {
    if (req === lbRequest) message("Couldn't load the leaderboard. " + ctx.cloud.errorText(e));
  }
}

// ---------- routing ----------

/** Shows the screen for this hash. Returns false if it isn't a Crowns / Sun & Moon / Path / Nonogram route. */
export async function routeLogic(hash) {
  const m = hash.match(/^#\/(crowns|sunmoon|path|nonogram)(?:\/(play|leaderboard)(?:\/([a-z]+-[a-z]+-\d\d))?)?$/);
  if (!m) { leaveGame(); document.documentElement.removeAttribute("data-lp"); return false; }
  const [, g, page, id] = m;
  current = g;
  document.documentElement.dataset.lp = g;
  try { await loadLevels(g); } catch {
    document.body.innerHTML = `<p style="padding:24px;font:16px system-ui">Couldn't load ${g}-levels.json. Run a local server (see README).</p>`;
    return true;
  }
  if (page === "play") {
    const level = id && levelById(id);
    if (level && level.game === g) {
      ctx.showScreen("lp-game-screen");
      if (!game || game.level.id !== id || game.isWon) { leaveGame(); startLevel(level); }
      else render();
      return true;
    }
    history.replaceState(null, "", `#/${g}`);
  }
  leaveGame();
  if (page === "leaderboard") {
    ctx.showScreen("lp-leaderboard-screen");
    document.title = `${GAME_NAMES[g]} · Leaderboard`;
    renderLeaderboard();
    return true;
  }
  if (hash !== `#/${g}` && page !== "play") history.replaceState(null, "", `#/${g}`);
  ctx.showScreen("lp-menu-screen");
  document.title = GAME_NAMES[g];
  renderMenu();
  syncLogic();
  return true;
}

/** Leaving the game screen: save now and forget the game (it's restored from the save next time). */
function leaveGame() {
  if (!game) return;
  revealNow(); // a broken rule left on the board still counts
  if (!game.isWon) persist({ flush: true });
  game = null;
  paused = false;
  gesture = null;
  $("lp-board-wrap").querySelectorAll(".lp-clues").forEach((e) => e.remove());
  $("lp-board-wrap").classList.remove("nono", "hide");
}

// ---------- setup ----------

export function initLogic(context) {
  ctx = context;
  setInterval(tick, 1000);
  setupBoardInput();
  $("lp-menu-back").onclick = () => { location.hash = "#/"; };
  $("lp-lb-btn").onclick = () => { location.hash = `#/${current}/leaderboard`; };
  $("lp-back").onclick = () => { location.hash = `#/${current}`; };
  $("lp-lb-back").onclick = () => { location.hash = `#/${current}`; };
  $("lp-lb-refresh").onclick = () => renderLeaderboard();
  $("lp-pause").onclick = () => setPaused(!paused);
  $("lp-resume").onclick = () => setPaused(false);
  $("lp-undo").onclick = doUndo;
  $("lp-restart").onclick = doRestart;
  $("lp-hint").onclick = doHint;
  $("lp-mode").onclick = toggleMode;
  $("lp-win-menu").onclick = () => { location.hash = `#/${current}`; };

  // Tab hidden / phone locked: pause and save right away.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && game && !$("lp-game-screen").hidden && game.started && !game.isWon) setPaused(true);
  });
  window.addEventListener("pagehide", () => { if (game && !game.isWon) persist({ flush: true }); });
  document.addEventListener("keydown", onKey);
}
