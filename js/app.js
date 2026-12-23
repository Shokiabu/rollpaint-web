// Screens, input and saved progress. Same behavior as the iOS GameController / GameView / LevelSelectView.
import { GameEngine, stars, isUnlocked, recordWin } from "./engine.js";
import { BoardView, paintFor } from "./board.js";
import { mergeProgress, sameProgress, leaderboardStats, rankEntries, cleanName } from "./progress.js";
import * as cloud from "./cloud.js";
import { initSudoku, routeSudoku, syncSudoku, solvedSummary } from "./sudoku/ui.js";
import { initLogic, routeLogic, syncLogic, solvedSummary as logicSummary } from "./logic/ui.js";

const PROGRESS_KEY = "rollpaint.progress.v2";
const $ = (id) => document.getElementById(id);

// ---------- progress (localStorage) ----------

function loadProgress() {
  try {
    const p = JSON.parse(localStorage.getItem(PROGRESS_KEY));
    if (p && typeof p.records === "object") return p;
  } catch { /* corrupted or blocked storage: start fresh */ }
  return { records: {} };
}
function saveProgress() {
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)); } catch { /* private mode: keep in memory */ }
  syncUp();
}

let levels = [];
let progress = loadProgress();
let game = null; // active Game

const SCREENS = ["home-screen", "select-screen", "game-screen", "leaderboard-screen", "sd-menu-screen", "sd-game-screen", "sd-leaderboard-screen",
  "lp-menu-screen", "lp-game-screen", "lp-leaderboard-screen"];
function showScreen(id) {
  for (const s of SCREENS) $(s).hidden = s !== id;
  // Sudoku, Crowns, Sun & Moon and Path follow the system dark mode; Rollpaint stays light.
  document.documentElement.classList.toggle("sd-mode", id.startsWith("sd-") || id.startsWith("lp-"));
}

// ---------- small views ----------

const STAR_PATH = "M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z";
function starRow(count, size) {
  const span = document.createElement("span");
  span.className = "stars";
  for (let i = 0; i < 3; i++) {
    span.insertAdjacentHTML("beforeend",
      `<svg class="${i < count ? "on" : ""}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="${STAR_PATH}"/></svg>`);
  }
  return span;
}

// ---------- home ----------

function showHome() {
  game?.destroy();
  game = null;
  showScreen("home-screen");
  document.title = "Rollpaint · Games";
  const total = Object.values(progress.records).reduce((n, r) => n + r.stars, 0);
  $("home-rp-detail").textContent = `${total}/${levels.length * 3} ★`;
  $("home-sd-detail").textContent = solvedSummary();
  for (const g of ["crowns", "sunmoon", "path", "nonogram"]) $(`home-${g}-detail`).textContent = logicSummary(g);
}

// ---------- level select ----------

function showSelect() {
  game?.destroy();
  game = null;
  showScreen("select-screen");
  document.title = "Rollpaint";

  const total = Object.values(progress.records).reduce((n, r) => n + r.stars, 0);
  $("star-total").innerHTML =
    `<svg width="15" height="15" viewBox="0 0 24 24" style="fill:currentColor;vertical-align:-2px" aria-hidden="true"><path d="${STAR_PATH}"/></svg> ${total}/${levels.length * 3}`;

  const grid = $("level-grid");
  grid.replaceChildren();
  for (const level of levels) {
    const rec = progress.records[level.id];
    const open = isUnlocked(progress, level.id);
    const tile = document.createElement("button");
    tile.className = "level-tile" + (rec ? " done" : "") + (open ? "" : " locked");
    if (rec) tile.style.background = paintFor(level.id);
    if (open) {
      tile.innerHTML = `<span class="num">${level.id}</span>`;
      tile.append(starRow(rec?.stars ?? 0, 9));
      tile.insertAdjacentHTML("beforeend", `<span class="best">${rec ? rec.bestTiles : "&nbsp;"}</span>`);
      tile.setAttribute("aria-label", `Level ${level.id}, ${rec?.stars ?? 0} stars`);
      tile.addEventListener("click", () => { location.hash = `#/level/${level.id}`; });
    } else {
      tile.innerHTML = `<svg class="lock" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3h1a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zm2 0h6V7a3 3 0 0 0-6 0z"/></svg><span class="num">${level.id}</span>`;
      tile.disabled = true;
      tile.style.opacity = 1;
      tile.setAttribute("aria-label", `Level ${level.id}, locked`);
    }
    grid.append(tile);
  }
}

// ---------- game ----------

class Game {
  constructor(level) {
    this.level = level;
    this.paint = paintFor(level.id);
    this.engine = GameEngine.fromLevel(level);
    this.solution = [...level.optimalTilesSolution];
    this.isAnimating = false;
    this.buffered = null;
    this.solutionMode = false;
    this.solutionStep = 0;
    this.autoPlay = false;
    this.showResult = false;
    this.view = new BoardView($("board"), level, this.paint);
    this.view.render(this.engine);
    document.documentElement.style.setProperty("--paint", this.paint);
    this.update();
  }

  destroy() { this.view.destroy(); }

  handle(dir) {
    if (this.solutionMode || this.engine.isComplete) return;
    if (this.isAnimating) { this.buffered = dir; return; } // keep only the latest swipe, run it when the slide ends
    this.perform(dir);
  }

  perform(dir) {
    const result = this.engine.swipe(dir);
    if (!result) return; // blocked: not a move
    this.isAnimating = true;
    this.view.animateSlide(result, () => this.slideFinished());
    this.update();
  }

  slideFinished() {
    this.isAnimating = false;
    if (this.engine.isComplete) {
      this.buffered = null;
      this.autoPlay = false;
      if (!this.solutionMode) {
        recordWin(progress, this.level.id, this.engine.tiles, this.engine.moves, this.level.optimalTiles);
        saveProgress();
      }
      this.update();
      this.view.playWin(() => { this.showResult = true; this.update(); });
      return;
    }
    if (this.solutionMode) {
      if (this.autoPlay) this.nextSolutionStep();
      this.update();
      return;
    }
    if (this.buffered) {
      const b = this.buffered;
      this.buffered = null;
      this.perform(b);
    }
    this.update();
  }

  restart() {
    this.engine.reset();
    this.buffered = null;
    this.isAnimating = false;
    this.showResult = false;
    this.solutionMode = false;
    this.autoPlay = false;
    this.solutionStep = 0;
    this.view.render(this.engine);
    this.update();
  }

  startSolution() { this.restart(); this.solutionMode = true; this.update(); }

  nextSolutionStep() {
    if (!this.solutionMode || this.isAnimating || this.solutionStep >= this.solution.length) return;
    const d = this.solution[this.solutionStep];
    this.solutionStep += 1;
    this.perform(d);
  }

  toggleAutoPlay() {
    if (!this.solutionMode) return;
    this.autoPlay = !this.autoPlay;
    if (this.autoPlay && !this.isAnimating) this.nextSolutionStep();
    this.update();
  }

  update() {
    const { engine: e, level } = this;
    $("moves").textContent = e.moves;
    $("tiles").textContent = e.tiles;
    $("painted-count").textContent = `${e.paintedCount} / ${level.floorCount}`;
    $("progress-fill").style.width = `${(e.paintedCount / level.floorCount) * 100}%`;

    $("play-controls").hidden = this.solutionMode;
    $("solution-controls").hidden = !this.solutionMode;
    $("solution-label").hidden = !this.solutionMode;
    if (this.solutionMode) {
      const finished = this.solutionStep >= this.solution.length;
      $("solution-label").textContent = `Solution · step ${this.solutionStep}/${this.solution.length}`;
      $("next-step-btn").disabled = this.autoPlay || this.isAnimating || finished;
      $("auto-btn").textContent = this.autoPlay ? "Pause" : "Auto";
      $("auto-btn").disabled = finished && !this.autoPlay;
    }

    $("result").hidden = !this.showResult;
    if (this.showResult) {
      $("result-title").textContent = this.solutionMode ? "Solution played" : `Level ${level.id} painted!`;
      $("result-stars").replaceChildren(this.solutionMode ? "" : starRow(stars(e.tiles, level.optimalTiles), 38));
      $("r-moves").textContent = e.moves;
      $("r-opt-moves").textContent = level.optimalMoves;
      $("r-tiles").textContent = e.tiles;
      $("r-opt-tiles").textContent = level.optimalTiles;
      const hasNext = level.id < levels.length && isUnlocked(progress, level.id + 1);
      $("next-btn").textContent = hasNext ? "Next" : "Levels";
      $("next-btn").onclick = () => { location.hash = hasNext ? `#/level/${level.id + 1}` : "#/rollpaint"; };
    }
  }
}

function showGame(level) {
  game?.destroy();
  showScreen("game-screen");
  document.title = `Rollpaint · Level ${level.id}`;
  $("level-title").textContent = `Level ${level.id}`;
  $("difficulty").textContent = level.difficulty;
  $("difficulty").classList.toggle("hard", level.difficulty === "HARD");
  $("opt-tiles").textContent = level.optimalTiles;
  $("opt-moves").textContent = `${level.optimalMoves} moves`;
  game = new Game(level);
}

// ---------- routing ----------

// #/ games · #/rollpaint levels · #/level/N · #/leaderboard · #/sudoku… (js/sudoku/ui.js)
// #/crowns… #/sunmoon… #/path… #/nonogram… (js/logic/ui.js)
async function route() {
  const hash = location.hash;
  const sudoku = await routeSudoku(hash);
  const logic = await routeLogic(hash);    // also runs for other routes, so a level in progress is saved on the way out
  if (sudoku || logic) { game?.destroy(); game = null; window.scrollTo(0, 0); return; }
  if (hash === "#/leaderboard") { showLeaderboard(); window.scrollTo(0, 0); return; }
  const m = hash.match(/^#\/level\/(\d+)$/);
  const id = m ? Number(m[1]) : 0;
  const level = levels.find((l) => l.id === id);
  if (level && isUnlocked(progress, id)) showGame(level);
  else if (m || hash === "#/rollpaint") {
    if (m) history.replaceState(null, "", "#/rollpaint");
    showSelect();
  } else {
    if (hash && hash !== "#/") history.replaceState(null, "", "#/");
    showHome();
  }
  window.scrollTo(0, 0);
}

// ---------- input ----------

function setupInput() {
  // Swipe on the board (24 px minimum, like iOS). touch-action:none on the board stops scroll and pinch-zoom there.
  const wrap = $("board-wrap");
  let start = null;
  wrap.addEventListener("pointerdown", (e) => {
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    wrap.setPointerCapture?.(e.pointerId);
  });
  const end = (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    start = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    game?.handle(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "R" : "L") : (dy > 0 ? "D" : "U"));
  };
  wrap.addEventListener("pointerup", end);
  wrap.addEventListener("pointercancel", () => { start = null; });

  // Belt and braces for iOS Safari: no rubber-band scrolling or pinch/double-tap zoom while playing.
  document.addEventListener("touchmove", (e) => { if (!$("game-screen").hidden) e.preventDefault(); }, { passive: false });
  for (const t of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(t, (e) => e.preventDefault());
  let lastTouchEnd = 0;
  document.addEventListener("touchend", (e) => {
    const now = Date.now();
    if (now - lastTouchEnd < 300 && !$("game-screen").hidden) e.preventDefault();
    lastTouchEnd = now;
  }, { passive: false });

  const KEYS = { ArrowUp: "U", ArrowDown: "D", ArrowLeft: "L", ArrowRight: "R", w: "U", s: "D", a: "L", d: "R" };
  document.addEventListener("keydown", (e) => {
    if (!game || e.metaKey || e.ctrlKey || e.altKey) return;
    const dir = KEYS[e.key];
    if (dir) { e.preventDefault(); game.handle(dir); }
    else if (e.key === "r" && !game.showResult) game.restart();
    else if (e.key === "Escape") location.hash = "#/rollpaint";
  });

  $("back-btn").onclick = () => { location.hash = "#/rollpaint"; };
  $("select-back-btn").onclick = () => { location.hash = "#/"; };
  $("restart-icon-btn").onclick = () => game?.restart();
  $("restart-btn").onclick = () => game?.restart();
  $("solution-btn").onclick = () => game?.startSolution();
  $("exit-solution-btn").onclick = () => game?.restart();
  $("next-step-btn").onclick = () => game?.nextSolutionStep();
  $("auto-btn").onclick = () => game?.toggleAutoPlay();
  $("retry-btn").onclick = () => game?.restart();
  $("leaderboard-btn").onclick = () => { location.hash = "#/leaderboard"; };
  $("lb-back-btn").onclick = () => { location.hash = "#/rollpaint"; };
  $("lb-refresh-btn").onclick = () => showLeaderboard();
}

// ---------- accounts + cloud sync ----------

let user = null;          // Firebase user, or null when signed out
let syncChain = Promise.resolve();
let authMode = "signin";  // or "signup"

function setSyncStatus(text) { $("sync-status").textContent = text; }

/** Saves local progress (and the leaderboard entry) to the signed-in account. Writes run one at a time. */
function syncUp() {
  if (!user) return;
  const u = user;
  setSyncStatus("Saving…");
  syncChain = syncChain
    .then(() => cloud.pushProgress(u.uid, progress, cleanName(u.displayName), leaderboardStats(progress)))
    .then(() => { if (user === u) setSyncStatus("✓ Progress saved to your account"); })
    .catch((e) => { if (user === u) setSyncStatus("Not saved: " + cloud.errorText(e)); });
}

/** After sign-in: combine this device's progress with the account's (best result per level wins). */
async function syncDown(u) {
  setSyncStatus("Loading your progress…");
  try {
    const remote = await cloud.pullProgress(u.uid);
    if (user !== u) return;
    const merged = mergeProgress(progress, remote);
    if (!sameProgress(merged, progress)) {
      progress = merged;
      try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)); } catch { /* ignore */ }
      if (!$("select-screen").hidden) showSelect();
    }
    if (!remote || !sameProgress(merged, remote)) syncUp();
    else setSyncStatus("✓ Progress saved to your account");
  } catch (e) {
    if (user === u) setSyncStatus("Couldn't load progress: " + cloud.errorText(e));
  }
}

function setAccountLabels(text) {
  for (const el of document.querySelectorAll(".account-label")) el.textContent = text;
}

function updateAccountUI() {
  setAccountLabels(user ? (cleanName(user.displayName) ?? "Account") : "Sign in");
  $("auth-form").hidden = !!user;
  $("account-view").hidden = !user;
  if (user) {
    $("account-email").textContent = user.email ?? "";
    $("rename-input").value = user.displayName ?? "";
  }
}

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === "signup";
  $("tab-signin").classList.toggle("on", !signup);
  $("tab-signup").classList.toggle("on", signup);
  $("name-field").hidden = !signup;
  $("account-title").textContent = signup ? "Create account" : "Sign in";
  $("auth-submit").textContent = signup ? "Create account" : "Sign in";
  $("auth-password").autocomplete = signup ? "new-password" : "current-password";
  $("forgot-btn").hidden = signup;
  $("auth-error").textContent = "";
  $("auth-ok").textContent = "";
}

function openAccount() {
  updateAccountUI();
  $("account").hidden = false;
  for (const id of ["auth-error", "auth-ok", "account-error", "account-ok"]) $(id).textContent = "";
}
function closeAccount() {
  $("account").hidden = true;
  $("auth-password").value = "";
  $("delete-password").value = "";
}

async function busy(button, task) {
  button.disabled = true;
  try { await task(); } finally { button.disabled = false; }
}

function setupAccount() {
  for (const b of document.querySelectorAll(".account-chip")) b.onclick = openAccount;
  $("account-close").onclick = closeAccount;
  $("account").addEventListener("click", (e) => { if (e.target === $("account")) closeAccount(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("account").hidden) closeAccount(); });
  $("tab-signin").onclick = () => setAuthMode("signin");
  $("tab-signup").onclick = () => setAuthMode("signup");

  $("auth-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const email = $("auth-email").value.trim(), password = $("auth-password").value;
    const err = (t) => { $("auth-error").textContent = t; };
    err("");
    if (!email) return err("Enter your email.");
    if (!password) return err("Enter your password.");
    let name = null;
    if (authMode === "signup") {
      name = cleanName($("auth-name").value);
      if (!name) return err("Pick a leaderboard name (1–20 characters). Everyone can see it.");
      if (password.length < 6) return err("Use a password with at least 6 characters.");
    }
    busy($("auth-submit"), async () => {
      try {
        if (authMode === "signup") {
          await cloud.signUp(email, password, name);
          syncUp(); // the name is set just after the account is created, so save the leaderboard entry again
          syncSudoku();
          syncLogic();
        } else {
          await cloud.signIn(email, password);
        }
        $("auth-password").value = "";
      } catch (e2) { err(cloud.errorText(e2)); }
    });
  });

  $("forgot-btn").onclick = () => {
    const email = $("auth-email").value.trim();
    $("auth-ok").textContent = "";
    if (!email) { $("auth-error").textContent = "Type your email above first, then tap “Forgot password?”."; return; }
    $("auth-error").textContent = "";
    busy($("forgot-btn"), async () => {
      try {
        await cloud.resetPassword(email);
        $("auth-ok").textContent = "If there's an account for that email, a reset link is on its way. Check your spam folder too.";
      } catch (e) {
        // Don't reveal whether an account exists; only show connection-type problems.
        if (e?.code === "auth/invalid-email" || e?.code === "auth/network-request-failed" || e?.code === "auth/too-many-requests") {
          $("auth-error").textContent = cloud.errorText(e);
        } else {
          $("auth-ok").textContent = "If there's an account for that email, a reset link is on its way. Check your spam folder too.";
        }
      }
    });
  };

  $("rename-btn").onclick = () => {
    const name = cleanName($("rename-input").value);
    $("account-error").textContent = "";
    $("account-ok").textContent = "";
    if (!name) { $("account-error").textContent = "Names must be 1–20 characters."; return; }
    busy($("rename-btn"), async () => {
      try {
        await cloud.setName(user, name);
        updateAccountUI();
        syncUp();
        syncSudoku(); // puts the new name on the Sudoku leaderboard entries too
        syncLogic();
        $("account-ok").textContent = "Name saved.";
      } catch (e) { $("account-error").textContent = cloud.errorText(e); }
    });
  };

  $("signout-btn").onclick = () => busy($("signout-btn"), async () => {
    try { await cloud.signOut(); closeAccount(); } catch (e) { $("account-error").textContent = cloud.errorText(e); }
  });

  $("delete-btn").onclick = () => {
    const password = $("delete-password").value;
    $("account-error").textContent = "";
    if (!password) { $("account-error").textContent = "Enter your password to confirm."; return; }
    busy($("delete-btn"), async () => {
      try {
        await syncChain;            // let any save in flight finish so nothing is left behind
        await cloud.deleteAccount(user, password);
        closeAccount();
      } catch (e) { $("account-error").textContent = cloud.errorText(e); }
    });
  };

  setAuthMode("signin");
  updateAccountUI();
  cloud.watchUser((u) => {
    const changed = (u?.uid ?? null) !== (user?.uid ?? null);
    user = u;
    updateAccountUI();
    if (u && changed) { syncDown(u); syncSudoku(); syncLogic(); }
    if (!$("leaderboard-screen").hidden) showLeaderboard();
    if (!$("sd-leaderboard-screen").hidden || !$("sd-menu-screen").hidden || !$("lp-leaderboard-screen").hidden || !$("lp-menu-screen").hidden) route();
  }).catch(() => { setAccountLabels("Offline"); });
}

// ---------- leaderboard ----------

let leaderboardRequest = 0;

async function showLeaderboard() {
  game?.destroy();
  game = null;
  showScreen("leaderboard-screen");
  document.title = "Rollpaint · Leaderboard";
  const list = $("lb-list");
  const message = (text) => {
    const li = document.createElement("li");
    li.className = "lb-message";
    li.textContent = text;
    list.replaceChildren(li);
  };
  $("lb-hint").textContent = user
    ? "Most stars first. Ties go to fewer tiles used."
    : "Most stars first. Sign in to put your name on the board.";
  message("Loading…");
  const req = ++leaderboardRequest;
  try {
    const entries = rankEntries(await cloud.fetchLeaderboard(100));
    if (req !== leaderboardRequest) return;
    if (!entries.length) return message("No one is on the board yet. Finish a level while signed in to be first!");
    list.replaceChildren(...entries.map((e, i) => {
      const li = document.createElement("li");
      li.className = "lb-row" + (user && e.uid === user.uid ? " me" : "");
      const cells = [
        ["lb-rank", String(i + 1)],
        ["lb-name", e.name],                                   // textContent: names are never treated as HTML
        ["lb-levels", `${e.levels} lvl`],
        ["lb-stars", `★ ${e.stars}`],
      ];
      for (const [cls, text] of cells) {
        const span = document.createElement("span");
        span.className = cls;
        span.textContent = text;
        li.append(span);
      }
      return li;
    }));
  } catch (e) {
    if (req === leaderboardRequest) message("Couldn't load the leaderboard. " + cloud.errorText(e));
  }
}

// ---------- start ----------

async function main() {
  setupInput();
  try {
    const res = await fetch("levels.json", { cache: "no-cache" });
    levels = await res.json();
  } catch {
    document.body.innerHTML = `<p style="padding:24px;font:16px system-ui">Couldn't load levels.json. If you opened index.html directly from Finder, run a local server instead (see README).</p>`;
    return;
  }
  initSudoku({ cloud, showScreen, openAccount, getUser: () => user, nameOf: (u) => cleanName(u?.displayName) });
  initLogic({ cloud, showScreen, openAccount, getUser: () => user, nameOf: (u) => cleanName(u?.displayName) });
  window.addEventListener("hashchange", route);
  route();
  setupAccount();
}

main();
