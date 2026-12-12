// Screens, input and saved progress. Same behavior as the iOS GameController / GameView / LevelSelectView.
import { GameEngine, stars, isUnlocked, recordWin } from "./engine.js";
import { BoardView, paintFor } from "./board.js";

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
}

let levels = [];
let progress = loadProgress();
let game = null; // active Game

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

// ---------- level select ----------

function showSelect() {
  game?.destroy();
  game = null;
  $("game-screen").hidden = true;
  $("select-screen").hidden = false;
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
      $("next-btn").onclick = () => { location.hash = hasNext ? `#/level/${level.id + 1}` : "#/"; };
    }
  }
}

function showGame(level) {
  game?.destroy();
  $("select-screen").hidden = true;
  $("game-screen").hidden = false;
  document.title = `Rollpaint · Level ${level.id}`;
  $("level-title").textContent = `Level ${level.id}`;
  $("difficulty").textContent = level.difficulty;
  $("difficulty").classList.toggle("hard", level.difficulty === "HARD");
  $("opt-tiles").textContent = level.optimalTiles;
  $("opt-moves").textContent = `${level.optimalMoves} moves`;
  game = new Game(level);
}

// ---------- routing ----------

function route() {
  const m = location.hash.match(/^#\/level\/(\d+)$/);
  const id = m ? Number(m[1]) : 0;
  const level = levels.find((l) => l.id === id);
  if (level && isUnlocked(progress, id)) showGame(level);
  else {
    if (m) history.replaceState(null, "", "#/");
    showSelect();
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
    else if (e.key === "Escape") location.hash = "#/";
  });

  $("back-btn").onclick = () => { location.hash = "#/"; };
  $("restart-icon-btn").onclick = () => game?.restart();
  $("restart-btn").onclick = () => game?.restart();
  $("solution-btn").onclick = () => game?.startSolution();
  $("exit-solution-btn").onclick = () => game?.restart();
  $("next-step-btn").onclick = () => game?.nextSolutionStep();
  $("auto-btn").onclick = () => game?.toggleAutoPlay();
  $("retry-btn").onclick = () => game?.restart();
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
  window.addEventListener("hashchange", route);
  route();
}

main();
