// Sudoku screens: difficulty menu, game, leaderboard. Saving to localStorage and (when signed in) Firestore.
// Routes: #/sudoku   #/sudoku/play/<difficulty>   #/sudoku/leaderboard
import {
  SudokuGame, DIFFICULTIES, DIFFICULTY_NAMES, MAX_MISTAKES, rowOf, colOf, boxOf,
  formatTime, emptyStats, recordSolve, mergeStats, nextPuzzle, rankSudoku,
} from "./engine.js";

const STATS_KEY = "rollpaint.sudoku.stats.v1";
const SAVES_KEY = "rollpaint.sudoku.saves.v1";
const $ = (id) => document.getElementById(id);

let ctx;                 // { cloud, showScreen, openAccount, getUser, nameOf }
let puzzles = null;      // from sudoku-puzzles.json
let stats = load(STATS_KEY, emptyStats());
let saves = load(SAVES_KEY, {});   // { [difficulty]: save + savedAt (ms) }
let game = null;
let selected = -1;
let notesMode = false;
let paused = false;
let lbDifficulty = "easy";
let cloudChain = Promise.resolve();
let cloudTimer = 0;
let lastLocalSave = 0;

// ---------- storage ----------

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: keep in memory */ }
}

function setSync(text) { $("sd-sync").textContent = text; }

/** Runs cloud writes one at a time, only while signed in. */
function cloudDo(task) {
  const u = ctx.getUser();
  if (!u) return Promise.resolve();
  cloudChain = cloudChain.then(() => task(u)).catch((e) => setSync("Not saved to your account: " + ctx.cloud.errorText(e)));
  return cloudChain;
}

/** Saves the current game on this device now, and to the account a moment later (or now with `flush`). */
function persist({ flush = false } = {}) {
  if (!game || game.isWon) return;
  const d = game.puzzle.difficulty;
  saves[d] = { ...game.toSave(), savedAt: Date.now() };
  store(SAVES_KEY, saves);
  lastLocalSave = Date.now();
  clearTimeout(cloudTimer);
  const push = () => { const s = saves[d]; if (s) cloudDo((u) => ctx.cloud.pushSudokuSave(u.uid, d, s)); };
  if (flush) push(); else cloudTimer = setTimeout(push, 2500);
}

async function loadPuzzles() {
  if (puzzles) return puzzles;
  const res = await fetch("sudoku-puzzles.json", { cache: "no-cache" });
  puzzles = (await res.json()).puzzles;
  return puzzles;
}
const puzzleById = (id) => puzzles?.find((p) => p.id === id);

// ---------- sync with the account ----------

/** Combines this device's Sudoku data with the account's, then uploads whatever the account is missing. */
export async function syncSudoku() {
  const u = ctx.getUser();
  if (!u) return;
  setSync("Syncing with your account…");
  try {
    const remote = await ctx.cloud.pullSudoku(u.uid);
    if (ctx.getUser() !== u) return;
    const merged = mergeStats(stats, remote.stats);
    const name = ctx.nameOf(u);

    // Solved puzzles and best clean times the account doesn't have (or has slower).
    const doneUp = {}, cleanUp = {};
    for (const [id, r] of Object.entries(merged.done)) {
      const theirs = remote.stats.done[id];
      if (!theirs || r.bestSeconds < theirs.bestSeconds) doneUp[id] = r;
    }
    for (const [d, r] of Object.entries(merged.bestClean)) {
      const theirs = remote.stats.bestClean[d];
      if (!theirs || r.bestSeconds < theirs.bestSeconds || theirs.name !== name) cleanUp[d] = r;
    }

    // In-progress games: the newer one wins. A save for a puzzle solved after it was saved is dropped.
    const playing = game && !game.isWon ? game.puzzle.difficulty : null;
    for (const d of DIFFICULTIES) {
      const mine = saves[d], theirs = remote.saves[d];
      const stale = (s) => s && merged.done[s.puzzleId] && merged.done[s.puzzleId].solvedAt > (s.savedAt ?? 0);
      if (d === playing) { persist({ flush: true }); continue; }
      if (stale(mine)) delete saves[d];
      if (stale(theirs)) {
        cloudDo((uu) => ctx.cloud.pushSudokuSave(uu.uid, d, null));
        if (saves[d]) cloudDo((uu) => ctx.cloud.pushSudokuSave(uu.uid, d, saves[d]));
        continue;
      }
      const local = saves[d];
      if (theirs && (!local || theirs.savedAt > (local.savedAt ?? 0))) saves[d] = theirs;
      else if (local && (!theirs || local.savedAt > theirs.savedAt)) cloudDo((uu) => ctx.cloud.pushSudokuSave(uu.uid, d, local));
    }

    stats = merged;
    store(STATS_KEY, stats);
    store(SAVES_KEY, saves);
    if (Object.keys(doneUp).length || Object.keys(cleanUp).length) {
      await cloudDo((uu) => ctx.cloud.pushSudokuStats(uu.uid, doneUp, cleanUp, name));
    }
    await cloudChain;
    if (ctx.getUser() === u) setSync("✓ Sudoku games and times are saved to your account.");
    if (!$("sd-menu-screen").hidden) renderMenu();
  } catch (e) {
    if (ctx.getUser() === u) setSync("Couldn't sync: " + ctx.cloud.errorText(e));
  }
}

// ---------- menu ----------

export function solvedSummary() {
  const n = Object.keys(stats.done).length;
  return n ? `${n}/200 solved` : "";
}

function renderMenu() {
  const box = $("sd-levels");
  box.replaceChildren();
  for (const d of DIFFICULTIES) {
    const solved = Object.values(stats.done).filter((r) => r.difficulty === d).length;
    const best = stats.bestClean[d];
    const save = saves[d];
    const card = document.createElement("div");
    card.className = `sd-level sd-${d}`;
    const info = document.createElement("div");
    info.className = "sd-level-info";
    info.innerHTML = `<b></b><span></span>`;
    info.querySelector("b").textContent = DIFFICULTY_NAMES[d];
    info.querySelector("span").textContent =
      `${solved}/50 solved` + (best ? ` · best ${formatTime(best.bestSeconds)}` : "");
    const buttons = document.createElement("div");
    buttons.className = "sd-level-btns";
    if (save) {
      const cont = document.createElement("button");
      cont.className = "pill filled";
      cont.textContent = `Continue ${formatTime(save.seconds)}`;
      cont.onclick = () => { location.hash = `#/sudoku/play/${d}`; };
      const fresh = document.createElement("button");
      fresh.className = "pill";
      fresh.textContent = "New";
      fresh.setAttribute("aria-label", `New ${DIFFICULTY_NAMES[d]} puzzle (drops the game in progress)`);
      fresh.onclick = () => { dropSave(d); location.hash = `#/sudoku/play/${d}`; };
      buttons.append(fresh, cont);
    } else {
      const play = document.createElement("button");
      play.className = "pill filled";
      play.textContent = "Play";
      play.onclick = () => { location.hash = `#/sudoku/play/${d}`; };
      buttons.append(play);
    }
    card.append(info, buttons);
    box.append(card);
  }
  if (!ctx.getUser()) setSync("Games are saved on this device. Sign in to continue them on your iPhone or another computer.");
}

function dropSave(d) {
  delete saves[d];
  store(SAVES_KEY, saves);
  cloudDo((u) => ctx.cloud.pushSudokuSave(u.uid, d, null));
}

// ---------- game ----------

function buildBoard() {
  const board = $("sd-board");
  if (board.childElementCount) return;
  for (let i = 0; i < 81; i++) {
    const cell = document.createElement("button");
    cell.className = "sd-cell";
    if (colOf(i) === 2 || colOf(i) === 5) cell.classList.add("br");
    if (rowOf(i) === 2 || rowOf(i) === 5) cell.classList.add("bb");
    cell.setAttribute("role", "gridcell");
    cell.dataset.i = i;
    cell.innerHTML = `<span class="v"></span><span class="n">${"<i></i>".repeat(9)}</span>`;
    cell.addEventListener("pointerdown", (e) => { e.preventDefault(); select(i); });
    board.append(cell);
  }
  const pad = $("sd-pad");
  for (let d = 1; d <= 9; d++) {
    const b = document.createElement("button");
    b.className = "sd-key";
    b.innerHTML = `<b>${d}</b><small></small>`;
    b.setAttribute("aria-label", `Enter ${d}`);
    b.addEventListener("click", () => input(d));
    pad.append(b);
  }
}

function startGame(d, { fresh = false } = {}) {
  if (fresh) dropSave(d);
  const save = saves[d];
  const puzzle = (save && puzzleById(save.puzzleId)) || nextPuzzle(puzzles, d, stats);
  game = new SudokuGame(puzzle, save);
  selected = -1;
  notesMode = false;
  paused = false;
  $("sd-title").textContent = DIFFICULTY_NAMES[d];
  $("sd-puzzle-id").textContent = "#" + Number(puzzle.id.split("-")[1]);
  document.title = `Sudoku · ${DIFFICULTY_NAMES[d]}`;
  $("sd-win").hidden = true;
  persist();
  render();
}

function select(i) {
  if (!game || paused) return;
  selected = i;
  render();
}

function input(d) {
  if (!game || paused || selected < 0 || !game.canPlay) return;
  if (notesMode && game.values[selected] === 0) {
    if (!game.toggleNote(selected, d)) return;
  } else {
    const r = game.place(selected, d);
    if (!r) return;
    navigator.vibrate?.(8);
    if (r === "wrong") flash(selected);
  }
  afterMove();
}

function afterMove() {
  if (game.isWon) return win();
  persist();
  render();
}

function flash(i) {
  const cell = $("sd-board").children[i];
  cell.classList.remove("shake");
  void cell.offsetWidth;
  cell.classList.add("shake");
}

function win() {
  clearTimeout(cloudTimer);
  const d = game.puzzle.difficulty;
  const res = recordSolve(stats, game);
  stats = res.stats;
  store(STATS_KEY, stats);
  delete saves[d];
  store(SAVES_KEY, saves);
  const user = ctx.getUser();
  const id = game.puzzle.id;
  cloudDo((u) => ctx.cloud.pushSudokuSave(u.uid, d, null));
  cloudDo((u) => ctx.cloud.pushSudokuStats(u.uid, { [id]: stats.done[id] }, res.improvedClean ? { [d]: stats.bestClean[d] } : {}, ctx.nameOf(u)));

  $("sd-w-time").textContent = formatTime(game.seconds);
  $("sd-w-mistakes").textContent = `${game.mistakes}/${MAX_MISTAKES}`;
  $("sd-w-hints").textContent = game.hints;
  let note;
  if (game.unranked) note = "Finished after 3 mistakes, so this one doesn't count for the leaderboard.";
  else if (game.hints) note = "Solved with hints, so it doesn't go on the leaderboard.";
  else if (res.improvedClean) note = user ? "New best clean time! It's on the leaderboard." : "New best clean time! Sign in to put your times on the leaderboard.";
  else note = `Your best clean ${DIFFICULTY_NAMES[d]} time: ${formatTime(stats.bestClean[d].bestSeconds)}.`;
  $("sd-w-note").textContent = note;
  render();
  setTimeout(() => { if (game?.isWon) $("sd-win").hidden = false; }, 450);
}

function setPaused(p) {
  if (!game || !game.canPlay) p = false;
  paused = p;
  if (p) persist({ flush: true });
  render();
}

function render() {
  if (!game) return;
  const g = game;
  const cells = $("sd-board").children;
  const sel = selected;
  const selVal = sel >= 0 ? g.values[sel] : 0;
  for (let i = 0; i < 81; i++) {
    const c = cells[i];
    const v = g.values[i];
    const related = sel >= 0 && i !== sel && (rowOf(i) === rowOf(sel) || colOf(i) === colOf(sel) || boxOf(i) === boxOf(sel));
    c.classList.toggle("given", g.isGiven(i));
    c.classList.toggle("user", !g.isGiven(i) && v !== 0);
    c.classList.toggle("wrong", g.isWrong(i));
    c.classList.toggle("sel", i === sel);
    c.classList.toggle("rel", related);
    c.classList.toggle("same", selVal !== 0 && v === selVal && i !== sel);
    c.querySelector(".v").textContent = v ? v : "";
    const notes = c.querySelector(".n");
    notes.hidden = v !== 0 || g.notes[i] === 0;
    if (!notes.hidden) {
      [...notes.children].forEach((el, k) => {
        el.textContent = g.hasNote(i, k + 1) ? k + 1 : "";
        el.classList.toggle("hl", selVal === k + 1);
      });
    }
    c.setAttribute("aria-label", `Row ${rowOf(i) + 1}, column ${colOf(i) + 1}, ${v ? v + (g.isWrong(i) ? ", wrong" : "") : "empty"}`);
  }
  [...$("sd-pad").children].forEach((b, k) => {
    const left = 9 - g.placedCount(k + 1);
    b.classList.toggle("done", left === 0);
    b.disabled = left === 0 || !g.canPlay;
    b.querySelector("small").textContent = left ? left : "";
  });
  $("sd-mistakes").textContent = `${g.mistakes}/${MAX_MISTAKES}`;
  $("sd-mistakes").classList.toggle("bad", g.mistakes > 0);
  $("sd-hints").textContent = g.hints;
  $("sd-time").textContent = formatTime(g.seconds);
  $("sd-notes").classList.toggle("on", notesMode);
  $("sd-notes").setAttribute("aria-pressed", String(notesMode));
  $("sd-notes-state").textContent = notesMode ? "On" : "Off";
  $("sd-undo").disabled = !g.canUndo;
  for (const id of ["sd-erase", "sd-hint", "sd-notes"]) $(id).disabled = !g.canPlay;
  $("sd-pause").disabled = !g.canPlay;
  $("sd-paused").hidden = !paused;
  $("sd-board").classList.toggle("hide", paused);
  $("sd-over").hidden = !g.isOver;
}

/** One second passed: count it only while the game is on screen, visible and running. */
function tick() {
  if (!game || $("sd-game-screen").hidden || paused || document.hidden || !game.canPlay || !$("account").hidden) return;
  game.tick(1);
  $("sd-time").textContent = formatTime(game.seconds);
  if (Date.now() - lastLocalSave > 10_000) persist(); // keep the timer in the save
}

// ---------- leaderboard ----------

let lbRequest = 0;
async function renderLeaderboard() {
  const tabs = $("sd-lb-tabs");
  if (!tabs.childElementCount) {
    for (const d of DIFFICULTIES) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = DIFFICULTY_NAMES[d];
      b.dataset.d = d;
      b.onclick = () => { lbDifficulty = d; renderLeaderboard(); };
      tabs.append(b);
    }
  }
  for (const b of tabs.children) b.classList.toggle("on", b.dataset.d === lbDifficulty);
  const list = $("sd-lb-list");
  const message = (text) => {
    const li = document.createElement("li");
    li.className = "lb-message";
    li.textContent = text;
    list.replaceChildren(li);
  };
  const user = ctx.getUser();
  $("sd-lb-hint").textContent = "Fastest clean solves: no hints and fewer than 3 mistakes." + (user ? "" : " Sign in to put your name on the board.");
  message("Loading…");
  const req = ++lbRequest;
  try {
    const entries = rankSudoku(await ctx.cloud.fetchSudokuLeaderboard(lbDifficulty, 100));
    if (req !== lbRequest) return;
    if (!entries.length) return message(`No ${DIFFICULTY_NAMES[lbDifficulty]} times yet. Solve one cleanly while signed in to be first!`);
    list.replaceChildren(...entries.map((e, i) => {
      const li = document.createElement("li");
      li.className = "lb-row" + (user && e.uid === user.uid ? " me" : "");
      for (const [cls, text] of [
        ["lb-rank", String(i + 1)],
        ["lb-name", e.name],
        ["lb-levels", e.mistakes ? `${e.mistakes} ✗` : ""],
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

/** Shows the Sudoku screen for this hash. Returns false if the hash isn't a Sudoku route. */
export async function routeSudoku(hash) {
  if (!hash.startsWith("#/sudoku")) { leaveSudoku(); return false; }
  try { await loadPuzzles(); } catch {
    document.body.innerHTML = `<p style="padding:24px;font:16px system-ui">Couldn't load sudoku-puzzles.json. Run a local server (see README).</p>`;
    return true;
  }
  const play = hash.match(/^#\/sudoku\/play\/(easy|medium|hard|expert)$/);
  if (play) {
    ctx.showScreen("sd-game-screen");
    buildBoard();
    if (!game || game.isWon || game.puzzle.difficulty !== play[1]) startGame(play[1]);
    else render();
    return true;
  }
  leaveSudoku();
  if (hash === "#/sudoku/leaderboard") {
    ctx.showScreen("sd-leaderboard-screen");
    document.title = "Sudoku · Leaderboard";
    renderLeaderboard();
    return true;
  }
  if (hash !== "#/sudoku") history.replaceState(null, "", "#/sudoku");
  ctx.showScreen("sd-menu-screen");
  document.title = "Sudoku";
  renderMenu();
  syncSudoku();
  return true;
}

/** Leaving the game screen: save now and forget the game (it's restored from the save next time). */
function leaveSudoku() {
  if (!game) return;
  if (!game.isWon) persist({ flush: true });
  game = null;
  paused = false;
}

// ---------- setup ----------

export function initSudoku(context) {
  ctx = context;
  setInterval(tick, 1000);

  $("sd-menu-back").onclick = () => { location.hash = "#/"; };
  $("sd-lb-btn").onclick = () => { location.hash = "#/sudoku/leaderboard"; };
  $("sd-back").onclick = () => { location.hash = "#/sudoku"; };
  $("sd-lb-back").onclick = () => { location.hash = "#/sudoku"; };
  $("sd-lb-refresh").onclick = () => renderLeaderboard();
  $("sd-pause").onclick = () => setPaused(!paused);
  $("sd-resume").onclick = () => setPaused(false);
  $("sd-undo").onclick = () => { if (game?.undo()) afterMove(); };
  $("sd-erase").onclick = () => { if (selected >= 0 && game?.erase(selected)) afterMove(); };
  $("sd-notes").onclick = () => { notesMode = !notesMode; render(); };
  $("sd-hint").onclick = () => {
    if (!game || paused) return;
    const i = game.hint(selected);
    if (i >= 0) { selected = i; afterMove(); }
  };
  $("sd-continue").onclick = () => { game?.continueAnyway(); persist(); render(); };
  $("sd-over-new").onclick = () => { if (game) startGame(game.puzzle.difficulty, { fresh: true }); };
  $("sd-win-menu").onclick = () => { location.hash = "#/sudoku"; };
  $("sd-win-next").onclick = () => { if (game) startGame(game.puzzle.difficulty, { fresh: true }); };

  // Tab hidden / phone locked: pause and save right away.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && game && !$("sd-game-screen").hidden && game.canPlay) setPaused(true);
  });
  window.addEventListener("pagehide", () => { if (game && !game.isWon) persist({ flush: true }); });

  // Keyboard: arrows move, 1-9 type, N notes, Backspace/Delete erase, Ctrl/Cmd+Z undo, Space pause, Esc back.
  document.addEventListener("keydown", (e) => {
    if (!game || $("sd-game-screen").hidden || !$("account").hidden) return;
    if (e.target instanceof HTMLInputElement) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (game.undo()) afterMove(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const moves = { ArrowUp: -9, ArrowDown: 9, ArrowLeft: -1, ArrowRight: 1 };
    if (e.key in moves) {
      e.preventDefault();
      if (paused) return;
      if (selected < 0) { select(40); return; }
      const r = rowOf(selected), c = colOf(selected);
      const nr = (r + (e.key === "ArrowUp" ? 8 : e.key === "ArrowDown" ? 1 : 0)) % 9;
      const nc = (c + (e.key === "ArrowLeft" ? 8 : e.key === "ArrowRight" ? 1 : 0)) % 9;
      select(nr * 9 + nc);
    } else if (/^[1-9]$/.test(e.key)) {
      e.preventDefault(); input(Number(e.key));
    } else if (e.key === "n" || e.key === "N") {
      notesMode = !notesMode; render();
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      if (selected >= 0 && game.erase(selected)) afterMove();
    } else if (e.key === " ") {
      e.preventDefault(); setPaused(!paused);
    } else if (e.key === "Escape") {
      location.hash = "#/sudoku";
    }
  });
}
