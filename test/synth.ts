// A drawn test clip with known answers: a pitch, a crowd, players with white
// socks (ball look-alikes), a pass, a hard shot with the camera panning after
// it, a cut, and a shot that comes at the camera. The ball is drawn with real
// motion blur (averaged over the shutter, in linear light), so the tracker
// sees what a camera would.

export interface SynthOptions {
  width: number;
  height: number;
  fps: number;
  /** pixels per metre in the first camera view */
  scale: number;
}

export const DEFAULTS: SynthOptions = { width: 1280, height: 720, fps: 50, scale: 40 };

export const BALL_M = 0.22;
const K_DRAG = 0.012; // 1/m: dv/dt = -k v²

interface Truth {
  duration: number;
  cut: number;
  shots: [
    { kick: number; stop: number; v0: number; dir: [number, number] },
    { kick: number; v0: number; dir: [number, number] },
    { kick: number; stop: number; v: [number, number, number] },
  ];
  mark: { x1: number; x2: number; y: number; metres: number; t: number };
}

export const TRUTH: Truth = {
  duration: 6,
  cut: 3.6,
  shots: [
    { kick: 0.5, stop: 1.5, v0: 12, dir: [1, 0] },
    { kick: 2.0, v0: 31.4, dir: norm([0.97, -0.243]) },
    { kick: 4.2, stop: 4.8, v: [5, 0, -25] },
  ],
  /** the mark: box edge to goal line, both on screen from t = 2.7 s */
  mark: { x1: 30, x2: 46.5, y: 27.5, metres: 16.5, t: 3.0 },
};

function norm(v: [number, number]): [number, number] {
  const n = Math.hypot(v[0], v[1]);
  return [v[0] / n, v[1] / n];
}

/** distance travelled after t seconds under quadratic drag */
function dragDist(v0: number, t: number) {
  return Math.log(1 + K_DRAG * v0 * t) / K_DRAG;
}
export function dragSpeed(v0: number, t: number) {
  return v0 / (1 + K_DRAG * v0 * t);
}

const START: [number, number] = [20, 34];
const GOAL_X = 46.5;
/** where the second shot stops, in the net */
const NET_X = 47.4;

/** Ball position in world metres (first view), or null after the cut. */
export function ballWorld(t: number): [number, number] {
  const [s1, s2] = TRUTH.shots;
  if (t < s1.kick) return START;
  const p1 = dragDist(s1.v0, s1.stop - s1.kick);
  const end1: [number, number] = [START[0] + p1, START[1]];
  if (t < s1.stop) return [START[0] + dragDist(s1.v0, t - s1.kick), START[1]];
  if (t < s2.kick) return end1;
  // shot 2 runs until it's a little past the goal line, then sits in the net
  const reach = (NET_X - end1[0]) / s2.dir[0];
  const d = Math.min(reach, dragDist(s2.v0, t - s2.kick));
  return [end1[0] + d * s2.dir[0], end1[1] + d * s2.dir[1]];
}

export function shot2Arrival(): { t: number; v: number } {
  const [s1, s2] = TRUTH.shots;
  const x0 = START[0] + dragDist(s1.v0, s1.stop - s1.kick);
  const reach = (NET_X - x0) / s2.dir[0];
  const tt = (Math.exp(reach * K_DRAG) - 1) / (K_DRAG * s2.v0);
  return { t: s2.kick + tt, v: dragSpeed(s2.v0, tt) };
}

interface View {
  s: number;
  camX: number;
  camY: number;
}

function view(t: number, o: SynthOptions): View {
  if (t >= TRUTH.cut) return { s: o.scale * 1.5, camX: 62, camY: 40 };
  const s2 = TRUTH.shots[1];
  const camX0 = 24;
  if (t < s2.kick) return { s: o.scale, camX: camX0, camY: 30 };
  const x0 = ballWorld(s2.kick)[0];
  return { s: o.scale, camX: camX0 + 0.6 * (ballWorld(t)[0] - x0), camY: 30 };
}

/** world → image for a view */
export function toImage(t: number, X: number, Y: number, o: SynthOptions = DEFAULTS): [number, number] {
  const v = view(t, o);
  return [(X - v.camX) * v.s + o.width / 2, (Y - v.camY) * v.s + o.height / 2];
}

/** After the cut the ball is drawn with a pinhole camera so it grows as it comes closer. */
export function ballAfterCut(t: number, o: SynthOptions): { x: number; y: number; d: number } {
  const f = 1.2 * o.width;
  const d0 = 10 * (o.width / 1280);
  const Z0 = (f * BALL_M) / d0;
  const s3 = TRUTH.shots[2];
  const tt = Math.max(0, Math.min(t, s3.stop) - s3.kick);
  const X = 0.4 + s3.v[0] * tt;
  const Y = 1.2 + s3.v[1] * tt;
  const Z = Z0 + s3.v[2] * tt;
  return { x: o.width / 2 + (f * X) / Z, y: o.height / 2 + (f * Y) / Z, d: (f * BALL_M) / Z };
}

function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function toSrgb(l: number): number {
  const c = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(c * 255)));
}

const PLAYERS = [
  { x: 26, y: 33, shirt: [40, 70, 200], socks: [40, 70, 200], vx: 0.6 },
  { x: 36, y: 31.5, shirt: [235, 235, 235], socks: [245, 245, 245], vx: -0.8 },
  { x: 32, y: 35.5, shirt: [235, 235, 235], socks: [245, 245, 245], vx: 0.3 },
  { x: 45.5, y: 30, shirt: [230, 220, 40], socks: [20, 20, 20], vx: 0 },
  { x: 58, y: 41, shirt: [235, 235, 235], socks: [245, 245, 245], vx: 0.5 },
  { x: 66, y: 43, shirt: [40, 70, 200], socks: [40, 70, 200], vx: -0.4 },
];

/** Draw frame i as RGBA. */
export function renderFrame(i: number, o: SynthOptions = DEFAULTS): Uint8ClampedArray {
  const t = i / o.fps;
  const { width: W, height: H } = o;
  const v = view(t, o);
  const out = new Uint8ClampedArray(W * H * 4);
  const wx = new Float32Array(W);
  for (let x = 0; x < W; x++) wx[x] = (x + 0.5 - W / 2) / v.s + v.camX;
  const after = t >= TRUTH.cut;
  const lw = 0.12;
  const px = 1 / v.s;
  const lineCov = (c: number, u: number) => {
    const k = (lw / 2 + px / 2 - Math.abs(u - c)) / px;
    return k <= 0 ? 0 : k >= 1 ? 1 : k;
  };
  // per column: crowd cell, grass cell, stripe and the two upright lines
  const cellX = new Int32Array(W);
  const grassX = new Int32Array(W);
  const stripeX = new Uint8Array(W);
  const panelX = new Uint8Array(W);
  const upright = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const X = wx[x];
    cellX[x] = Math.floor(X / 0.3);
    grassX[x] = Math.floor(X / 0.45);
    stripeX[x] = Math.floor(X / 5) % 2 === 0 ? 1 : 0;
    panelX[x] = Math.floor(X / 4) % 2 === 0 ? 1 : 0;
    upright[x] = Math.max(lineCov(30, X), lineCov(GOAL_X, X));
  }
  for (let y = 0; y < H; y++) {
    const Y = (y + 0.5 - H / 2) / v.s + v.camY;
    const crowd = Y < 25.4 || (after && Y < 35.6);
    const boards = !crowd && (Y < 26.2 || (after && Y < 36.3));
    const cellY = Math.floor(Y / 0.3);
    const grassY = Math.floor(Y / 0.45);
    const touch = lineCov(27.5, Y);
    const uprightRow = Y > 26.8 && Y < 40;
    let p = y * W * 4;
    for (let x = 0; x < W; x++, p += 4) {
      let r: number;
      let g: number;
      let b: number;
      if (crowd) {
        const h = hash(cellX[x], cellY);
        const h2 = hash(cellX[x] + 7, cellY - 3);
        r = 40 + h * 150;
        g = 35 + h2 * 110;
        b = 45 + ((h + h2) % 1) * 120;
      } else if (boards) {
        const even = panelX[x] === 1;
        r = even ? 30 : 200;
        g = even ? 60 : 40;
        b = even ? 150 : 40;
      } else {
        const stripe = stripeX[x] === 1;
        const n = hash(grassX[x], grassY) * 10 - 5;
        r = (stripe ? 52 : 60) + n;
        g = (stripe ? 128 : 142) + n;
        b = (stripe ? 52 : 60) + n;
        let line = uprightRow ? upright[x] : 0;
        if (wx[x] > 0 && wx[x] < GOAL_X && touch > line) line = touch;
        if (line > 0) {
          r = r + (235 - r) * line;
          g = g + (235 - g) * line;
          b = b + (235 - b) * line;
        }
      }
      out[p] = r;
      out[p + 1] = g;
      out[p + 2] = b;
      out[p + 3] = 255;
    }
  }
  // players: shirt, shorts, socks
  for (const pl of PLAYERS) {
    const X = pl.x + pl.vx * t;
    const rect = (x0: number, y0: number, w: number, h: number, c: number[]) => {
      const [ax, ay] = [(x0 - v.camX) * v.s + W / 2, (y0 - v.camY) * v.s + H / 2];
      for (let y = Math.max(0, Math.floor(ay)); y < Math.min(H, Math.ceil(ay + h * v.s)); y++) {
        for (let x = Math.max(0, Math.floor(ax)); x < Math.min(W, Math.ceil(ax + w * v.s)); x++) {
          const p = (y * W + x) * 4;
          out[p] = c[0];
          out[p + 1] = c[1];
          out[p + 2] = c[2];
        }
      }
    };
    rect(X - 0.3, pl.y - 1.8, 0.6, 0.75, pl.shirt);
    rect(X - 0.25, pl.y - 1.05, 0.5, 0.35, [20, 20, 30]);
    rect(X - 0.28, pl.y - 0.7, 0.18, 0.45, [210, 180, 150]);
    rect(X + 0.1, pl.y - 0.7, 0.18, 0.45, [210, 180, 150]);
    rect(X - 0.28, pl.y - 0.3, 0.18, 0.3, pl.socks);
    rect(X + 0.1, pl.y - 0.3, 0.18, 0.3, pl.socks);
  }
  drawBall(out, t, o, v);
  return out;
}

function ballAt(t: number, o: SynthOptions, v: View): { x: number; y: number; d: number } {
  if (t >= TRUTH.cut) return ballAfterCut(t, o);
  const [X, Y] = ballWorld(t);
  return { x: (X - v.camX) * v.s + o.width / 2, y: (Y - v.camY) * v.s + o.height / 2, d: BALL_M * v.s };
}

/** The ball's true centre in the image at frame time t (middle of the exposure). */
export function ballImage(t: number, o: SynthOptions = DEFAULTS) {
  return ballAt(t, o, view(t, o));
}

function drawBall(out: Uint8ClampedArray, t: number, o: SynthOptions, v: View) {
  const W = o.width;
  const H = o.height;
  const shutter = 0.5 / o.fps;
  // the camera pans during the exposure too; keep the view fixed and move the ball relative to it
  const subs: Array<{ x: number; y: number; d: number }> = [];
  const a = ballAt(t - shutter / 2, o, view(t - shutter / 2, o));
  const b = ballAt(t + shutter / 2, o, view(t + shutter / 2, o));
  const n = Math.max(1, Math.min(24, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2)));
  for (let k = 0; k < n; k++) {
    const tt = t - shutter / 2 + (shutter * (k + 0.5)) / n;
    const sameView = (tt >= TRUTH.cut) === (t >= TRUTH.cut);
    if (!sameView) continue;
    subs.push(ballAt(tt, o, view(tt, o)));
  }
  if (!subs.length) return;
  const r = Math.max(...subs.map((s) => s.d)) / 2;
  const x0 = Math.max(0, Math.floor(Math.min(...subs.map((s) => s.x)) - r - 2));
  const x1 = Math.min(W - 1, Math.ceil(Math.max(...subs.map((s) => s.x)) + r + 2));
  const y0 = Math.max(0, Math.floor(Math.min(...subs.map((s) => s.y)) - r - 2));
  const y1 = Math.min(H - 1, Math.ceil(Math.max(...subs.map((s) => s.y)) + r + 2));
  const SS = 4;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let cov = 0;
      let shade = 0;
      for (const s of subs) {
        const rr = s.d / 2;
        for (let j = 0; j < SS; j++) {
          for (let i = 0; i < SS; i++) {
            const dx = x + (i + 0.5) / SS - s.x;
            const dy = y + (j + 0.5) / SS - s.y;
            if (dx * dx + dy * dy <= rr * rr) {
              cov += 1;
              // lit from above: a little darker underneath
              shade += 0.78 - 0.2 * (dy / rr);
            }
          }
        }
      }
      const total = subs.length * SS * SS;
      if (cov === 0) continue;
      const c = cov / total;
      const lightBall = shade / cov;
      const p = (y * W + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const bg = LIN[out[p + ch]];
        out[p + ch] = toSrgb(bg * (1 - c) + lightBall * c);
      }
    }
  }
}

export function frameCount(o: SynthOptions = DEFAULTS) {
  return Math.round(TRUTH.duration * o.fps);
}
