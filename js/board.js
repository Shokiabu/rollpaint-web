// Canvas renderer: raised 3D wall blocks, flat floor tiles and a glossy ball.
// Mirrors the iOS BoardScene.swift (same sizes, colors and animation timings).

export const PALETTE = {
  background: "#F6EDE1",
  floor: "#EBDCC8",
  floorLine: "#DCC8B0",
  wallTop: "#9A6275",
  wallHighlight: "#B27C8E",
  wallSide: "#633A4B",
  ink: "#3B2530",
  card: "#FFF8EF",
  gold: "#E9A923",
  paints: ["#E2466E", "#27A77E", "#8E55CF", "#EDB02F", "#C93F5A", "#5DAE3E", "#C4489F", "#B8413A"],
};

export const paintFor = (levelId) => PALETTE.paints[(levelId - 1) % PALETTE.paints.length];

const SECONDS_PER_CELL = 0.035;
const easeOut = (t) => 1 - (1 - t) * (1 - t);
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
const clamp01 = (t) => Math.max(0, Math.min(1, t));

export class BoardView {
  constructor(canvas, level, paintColor) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.level = level;
    this.paintColor = paintColor;
    this.w = level.width;
    this.h = level.height;
    this.paintAt = new Float64Array(this.w * this.h).fill(-1); // -1 hidden, else time the paint appeared (ms)
    this.ball = { row: 0, col: 0 };
    this.slide = null;     // { result, start, painted, done }
    this.bump = null;      // { horizontal, start }
    this.win = null;       // { start, center, done, confetti }
    this.raf = 0;
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
  }

  destroy() {
    this.observer.disconnect();
    cancelAnimationFrame(this.raf);
  }

  /** Full redraw from an engine state; drops any animation in flight (restart). */
  render(engine) {
    this.slide = null;
    this.bump = null;
    this.win = null;
    this.engine = engine;
    for (let r = 0; r < this.h; r++) {
      for (let c = 0; c < this.w; c++) this.paintAt[r * this.w + c] = engine.isPainted(r, c) ? 0 : -1;
    }
    this.ball = { row: engine.ball.row, col: engine.ball.col };
    this.invalidate();
  }

  /** Slides the ball cell by cell at a constant speed, painting each tile as it is crossed. */
  animateSlide(result, done) {
    this.slide = { result, start: performance.now(), painted: 0, done };
    this.invalidate();
  }

  /** Ripple of the paint outward from the ball, a hop, and confetti. Calls done after 1.1 s. */
  playWin(done) {
    if (navigator.vibrate) navigator.vibrate([12, 40, 12]);
    const s = this.cell;
    const colors = [...PALETTE.paints, PALETTE.gold, "#FFFFFF"];
    const confetti = Array.from({ length: 70 }, () => {
      const angle = Math.random() * Math.PI * 2;
      const speed = (3 + Math.random() * 6);
      return {
        color: colors[Math.floor(Math.random() * colors.length)],
        dx: Math.cos(angle) * speed,
        dy: -Math.sin(angle) * speed + 3,   // drifts down, like the iOS version
        rot0: Math.random() * Math.PI,
        spin: (Math.random() * 12 - 6),
      };
    });
    this.win = { start: performance.now(), center: { ...this.ball }, done, confetti };
    this.invalidate();
  }

  // ---------- layout ----------

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.cssW = rect.width;
    this.cssH = rect.height;
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.dpr = dpr;
    const margin = 6;
    this.cell = Math.max(4, Math.floor(Math.min((rect.width - 2 * margin) / this.w, (rect.height - 2 * margin) / (this.h + 0.3))));
    const boardW = this.w * this.cell, boardH = (this.h + 0.3) * this.cell;
    this.ox = Math.round((rect.width - boardW) / 2);
    this.oy = Math.round((rect.height - boardH) / 2 + 0.3 * this.cell); // top of row 0 (walls rise above it)
    this.invalidate();
  }

  invalidate() {
    if (!this.raf) this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  get busy() { return !!(this.slide || this.bump || this.win || this.paintAnimating); }

  // ---------- frame ----------

  frame() {
    this.raf = 0;
    const now = performance.now();
    this.step(now);
    this.draw(now);
    if (this.busy) this.invalidate();
  }

  step(now) {
    const sl = this.slide;
    if (sl) {
      const { path, newlyPainted, direction } = sl.result;
      const progress = (now - sl.start) / 1000 / SECONDS_PER_CELL; // cells travelled
      const reached = Math.min(path.length, Math.floor(progress));
      for (; sl.painted < reached; sl.painted++) {
        const c = path[sl.painted];
        if (newlyPainted[sl.painted]) this.paintAt[c.row * this.w + c.col] = sl.start + (sl.painted + 1) * SECONDS_PER_CELL * 1000;
      }
      if (progress >= path.length) {
        this.ball = { ...path[path.length - 1] };
        this.slide = null;
        this.bump = { horizontal: direction === "L" || direction === "R", start: now };
        sl.done();
      } else {
        const from = reached === 0 ? sl.result.from : path[reached - 1];
        const to = path[reached];
        const f = progress - reached;
        this.ball = { row: from.row + (to.row - from.row) * f, col: from.col + (to.col - from.col) * f };
      }
    }
    if (this.bump && now - this.bump.start > 190) this.bump = null;
    if (this.win && now - this.win.start >= 1100) {
      const done = this.win.done;
      this.win = null;
      done();
    }
  }

  center(row, col) {
    return { x: this.ox + (col + 0.5) * this.cell, y: this.oy + (row + 0.5) * this.cell };
  }

  draw(now) {
    if (!this.cell || !this.engine) return;
    const ctx = this.ctx, s = this.cell, board = this.engine.board;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = PALETTE.background;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    // Floor + paint
    this.paintAnimating = false;
    const win = this.win;
    for (let r = 0; r < this.h; r++) {
      for (let c = 0; c < this.w; c++) {
        if (!board.isFloor(r, c)) continue;
        const x = this.ox + c * s, y = this.oy + r * s;
        ctx.fillStyle = PALETTE.floorLine;
        ctx.fillRect(x, y, s, s);
        ctx.fillStyle = PALETTE.floor;
        ctx.fillRect(x + 0.5, y + 0.5, s - 1, s - 1);
        const t0 = this.paintAt[r * this.w + c];
        if (t0 < 0 || t0 > now) { if (t0 > now) this.paintAnimating = true; continue; }
        let scale = 1, alpha = 1;
        if (t0 > 0) {
          const k = (now - t0) / 120;
          if (k < 1) { scale = 0.35 + 0.65 * k; this.paintAnimating = true; }
        }
        if (win) {
          const dist = Math.hypot(r - win.center.row, c - win.center.col);
          const t = now - win.start - dist * 25;
          if (t > 0 && t < 120) { scale = 1 + 0.25 * (t / 120); alpha = 1 - 0.45 * (t / 120); }
          else if (t >= 120 && t < 280) { scale = 1.25 - 0.25 * ((t - 120) / 160); }
          if (t >= 120 && t < 320) alpha = 0.55 + 0.45 * ((t - 120) / 200);
        }
        const size = (s - 1) * scale;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = this.paintColor;
        ctx.fillRect(x + s / 2 - size / 2, y + s / 2 - size / 2, size, size);
        ctx.globalAlpha = 1;
      }
    }

    // Walls (only those next to the floor), lower rows drawn last so they sit in front.
    const depth = s * 0.3, hl = Math.max(1, s * 0.12);
    for (let r = 0; r < this.h; r++) {
      for (let c = 0; c < this.w; c++) {
        if (board.isFloor(r, c) || !this.touchesFloor(board, r, c)) continue;
        const x = this.ox + c * s, y = this.oy + r * s;
        ctx.fillStyle = PALETTE.wallSide;
        ctx.fillRect(x, y, s, s);
        ctx.fillStyle = PALETTE.wallTop;
        ctx.fillRect(x, y - depth, s, s);
        ctx.fillStyle = PALETTE.wallHighlight;
        ctx.fillRect(x, y - depth, s, hl);
      }
    }

    this.drawBall(now);
    if (win) this.drawConfetti(now);
  }

  touchesFloor(board, r, c) {
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (board.isFloor(r + dr, c + dc)) return true;
    return false;
  }

  drawBall(now) {
    const ctx = this.ctx, s = this.cell, R = s * 0.36;
    const { x, y } = this.center(this.ball.row, this.ball.col);

    // squash on impact
    let sx = 1, sy = 1;
    if (this.bump) {
      const t = now - this.bump.start;
      const a = this.bump.horizontal ? 0.72 : 1.22, b = this.bump.horizontal ? 1.22 : 0.72;
      if (t < 50) { const k = t / 50; sx = 1 + (a - 1) * k; sy = 1 + (b - 1) * k; }
      else { const k = easeOut(clamp01((t - 50) / 140)); sx = a + (1 - a) * k; sy = b + (1 - b) * k; }
    }
    // hop twice on win
    let lift = 0;
    if (this.win) {
      const t = now - this.win.start;
      if (t < 720) {
        const k = (t % 360) / 360;
        lift = (k < 0.5 ? easeInOut(k * 2) : easeInOut((1 - k) * 2)) * s * 0.6;
      }
    }

    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.beginPath();
    ctx.ellipse(x + R * 0.15, y + R * 0.8, R, R * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(x, y - lift);
    ctx.scale(sx, sy);
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.fillStyle = "#E9E0D8";
    ctx.fill();
    ctx.lineWidth = Math.max(0.5, s * 0.03);
    ctx.strokeStyle = "#D6C9BE";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-R * 0.1, -R * 0.1, R * 0.82, 0, Math.PI * 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-R * 0.35, -R * 0.42, R * 0.275, R * 0.19, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#F3EEE9";
    ctx.stroke();
    ctx.restore();
  }

  drawConfetti(now) {
    const ctx = this.ctx, s = this.cell, w = this.win;
    const t = clamp01((now - w.start) / 1000);
    const k = easeOut(t);
    const alpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
    const c0 = this.center(w.center.row, w.center.col);
    ctx.globalAlpha = Math.max(0, alpha);
    for (const p of w.confetti) {
      ctx.save();
      ctx.translate(c0.x + p.dx * s * k, c0.y + p.dy * s * k);
      ctx.rotate(p.rot0 + p.spin * t);
      ctx.fillStyle = p.color;
      ctx.fillRect(-s * 0.14, -s * 0.09, s * 0.28, s * 0.18);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
}
