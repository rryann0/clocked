// Following the camera: track textured background spots from one frame to the
// next (pyramidal Lucas–Kanade) and fit one pan/zoom/turn to them, ignoring the
// spots that move on their own (players, the ball).

import { Gray, pyramid, sample } from './image';

/** x' = a·x − b·y + tx, y' = b·x + a·y + ty (pan, zoom and a little turn). */
export interface Sim {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

export const IDENTITY: Sim = { a: 1, b: 0, tx: 0, ty: 0 };

export function apply(s: Sim, x: number, y: number): [number, number] {
  return [s.a * x - s.b * y + s.tx, s.b * x + s.a * y + s.ty];
}

/** Apply only the zoom and turn, for directions and offsets. */
export function applyLinear(s: Sim, x: number, y: number): [number, number] {
  return [s.a * x - s.b * y, s.b * x + s.a * y];
}

/** outer ∘ inner: apply inner first. */
export function compose(outer: Sim, inner: Sim): Sim {
  return {
    a: outer.a * inner.a - outer.b * inner.b,
    b: outer.a * inner.b + outer.b * inner.a,
    tx: outer.a * inner.tx - outer.b * inner.ty + outer.tx,
    ty: outer.b * inner.tx + outer.a * inner.ty + outer.ty,
  };
}

export function invert(s: Sim): Sim {
  const n = s.a * s.a + s.b * s.b;
  const a = s.a / n;
  const b = -s.b / n;
  return { a, b, tx: -(a * s.tx - b * s.ty), ty: -(b * s.tx + a * s.ty) };
}

export function zoomOf(s: Sim): number {
  return Math.hypot(s.a, s.b);
}

/** A transform measured on a picture k times smaller, moved to full size. */
export function upscale(s: Sim, k: number): Sim {
  return { a: s.a, b: s.b, tx: s.tx * k, ty: s.ty * k };
}

export interface Motion {
  /** previous frame → this frame, in analysis pixels */
  sim: Sim;
  ok: boolean;
  points: number;
  inliers: number;
  /** how far the background moved, analysis pixels */
  shift: number;
  /** too little texture to follow (plain grass, sky): assumed still */
  blind: boolean;
}

const WIN = 4;
const LEVELS = 4;

/** Corner strength (smaller eigenvalue of the structure tensor), best one per grid cell. */
export function pickCorners(g: Gray, cols = 16, rows = 9, margin = 10): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const cw = (g.w - 2 * margin) / cols;
  const ch = (g.h - 2 * margin) / rows;
  const d = g.data;
  const w = g.w;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let best = 0;
      let bx = -1;
      let by = -1;
      const x0 = Math.floor(margin + c * cw);
      const y0 = Math.floor(margin + r * ch);
      const x1 = Math.floor(margin + (c + 1) * cw);
      const y1 = Math.floor(margin + (r + 1) * ch);
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          let sxx = 0;
          let syy = 0;
          let sxy = 0;
          for (let j = -2; j <= 2; j++) {
            const row = (y + j) * w;
            for (let i = -2; i <= 2; i++) {
              const p = row + x + i;
              const ix = d[p + 1] - d[p - 1];
              const iy = d[p + w] - d[p - w];
              sxx += ix * ix;
              syy += iy * iy;
              sxy += ix * iy;
            }
          }
          const tr = sxx + syy;
          const det = sxx * syy - sxy * sxy;
          const lmin = tr / 2 - Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
          if (lmin > best) {
            best = lmin;
            bx = x;
            by = y;
          }
        }
      }
      // 25 pixels with a gradient of ~6 grey levels in both directions
      if (bx >= 0 && best > 25 * 36) out.push([bx, by]);
    }
  }
  return out;
}

const tmplBuf = new Float32Array((2 * WIN + 1) ** 2);
const ixBuf = new Float32Array((2 * WIN + 1) ** 2);
const iyBuf = new Float32Array((2 * WIN + 1) ** 2);

/** Track one point from prev to next. Returns null when it can't. */
export function trackPoint(
  prev: Gray[],
  next: Gray[],
  x: number,
  y: number,
  gx: number,
  gy: number,
): [number, number] | null {
  const L = Math.min(prev.length, next.length);
  let dx = gx / 2 ** (L - 1);
  let dy = gy / 2 ** (L - 1);
  for (let l = L - 1; l >= 0; l--) {
    const P = prev[l];
    const N = next[l];
    const k = 2 ** l;
    const px = x / k;
    const py = y / k;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    let n = 0;
    for (let j = -WIN; j <= WIN; j++) {
      for (let i = -WIN; i <= WIN; i++) {
        const t = sample(P, px + i, py + j);
        const ix = (sample(P, px + i + 1, py + j) - sample(P, px + i - 1, py + j)) / 2;
        const iy = (sample(P, px + i, py + j + 1) - sample(P, px + i, py + j - 1)) / 2;
        tmplBuf[n] = t;
        ixBuf[n] = ix;
        iyBuf[n] = iy;
        sxx += ix * ix;
        syy += iy * iy;
        sxy += ix * iy;
        n++;
      }
    }
    const det = sxx * syy - sxy * sxy;
    if (det < 1e-3) return null;
    for (let it = 0; it < 12; it++) {
      let bx = 0;
      let by = 0;
      let m = 0;
      for (let j = -WIN; j <= WIN; j++) {
        for (let i = -WIN; i <= WIN; i++) {
          const diff = tmplBuf[m] - sample(N, px + dx + i, py + dy + j);
          bx += diff * ixBuf[m];
          by += diff * iyBuf[m];
          m++;
        }
      }
      const ux = (syy * bx - sxy * by) / det;
      const uy = (sxx * by - sxy * bx) / det;
      dx += ux;
      dy += uy;
      if (ux * ux + uy * uy < 1e-4) break;
    }
    if (l > 0) {
      dx *= 2;
      dy *= 2;
    }
  }
  const nx = x + dx;
  const ny = y + dy;
  const G = next[0];
  if (!(nx > WIN && ny > WIN && nx < G.w - WIN - 1 && ny < G.h - WIN - 1)) return null;
  return [nx, ny];
}

/** Two point pairs → the one similarity that maps them. */
function fromTwo(p1: [number, number], p2: [number, number], q1: [number, number], q2: [number, number]): Sim | null {
  const ux = p2[0] - p1[0];
  const uy = p2[1] - p1[1];
  const vx = q2[0] - q1[0];
  const vy = q2[1] - q1[1];
  const n = ux * ux + uy * uy;
  if (n < 1) return null;
  // (vx + i vy) / (ux + i uy)
  const a = (vx * ux + vy * uy) / n;
  const b = (vy * ux - vx * uy) / n;
  return { a, b, tx: q1[0] - (a * p1[0] - b * p1[1]), ty: q1[1] - (b * p1[0] + a * p1[1]) };
}

/** Least squares similarity over the chosen pairs. */
export function fitSim(ps: Array<[number, number]>, qs: Array<[number, number]>, idx: number[], weights?: number[]): Sim {
  let sw = 0;
  let pmx = 0;
  let pmy = 0;
  let qmx = 0;
  let qmy = 0;
  for (const i of idx) {
    const w = weights ? weights[i] : 1;
    sw += w;
    pmx += w * ps[i][0];
    pmy += w * ps[i][1];
    qmx += w * qs[i][0];
    qmy += w * qs[i][1];
  }
  pmx /= sw;
  pmy /= sw;
  qmx /= sw;
  qmy /= sw;
  let num1 = 0;
  let num2 = 0;
  let den = 0;
  for (const i of idx) {
    const w = weights ? weights[i] : 1;
    const ux = ps[i][0] - pmx;
    const uy = ps[i][1] - pmy;
    const vx = qs[i][0] - qmx;
    const vy = qs[i][1] - qmy;
    num1 += w * (ux * vx + uy * vy);
    num2 += w * (ux * vy - uy * vx);
    den += w * (ux * ux + uy * uy);
  }
  if (den < 1e-9) return { a: 1, b: 0, tx: qmx - pmx, ty: qmy - pmy };
  const a = num1 / den;
  const b = num2 / den;
  return { a, b, tx: qmx - (a * pmx - b * pmy), ty: qmy - (b * pmx + a * pmy) };
}

/** Seeded random numbers so the same clip always gives the same answer. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

export function robustSim(
  ps: Array<[number, number]>,
  qs: Array<[number, number]>,
  tol: number,
): { sim: Sim; inliers: number[] } | null {
  const n = ps.length;
  if (n < 4) return null;
  const rand = rng(n * 7919 + 17);
  let best: number[] = [];
  for (let it = 0; it < 150; it++) {
    const i = Math.floor(rand() * n);
    let j = Math.floor(rand() * n);
    if (j === i) j = (j + 1) % n;
    const s = fromTwo(ps[i], ps[j], qs[i], qs[j]);
    if (!s) continue;
    const z = zoomOf(s);
    if (z < 0.7 || z > 1.4) continue;
    const inl: number[] = [];
    for (let k = 0; k < n; k++) {
      const [x, y] = apply(s, ps[k][0], ps[k][1]);
      if (Math.hypot(x - qs[k][0], y - qs[k][1]) < tol) inl.push(k);
    }
    if (inl.length > best.length) best = inl;
  }
  if (best.length < 3) return null;
  let sim = fitSim(ps, qs, best);
  for (let pass = 0; pass < 2; pass++) {
    const inl: number[] = [];
    for (let k = 0; k < n; k++) {
      const [x, y] = apply(sim, ps[k][0], ps[k][1]);
      if (Math.hypot(x - qs[k][0], y - qs[k][1]) < tol) inl.push(k);
    }
    if (inl.length < 3) break;
    best = inl;
    sim = fitSim(ps, qs, best);
  }
  return { sim, inliers: best };
}

/** Feeds frames in order and reports how the camera moved since the last one. */
export class CameraFollower {
  private prev: Gray[] | null = null;
  private last: Sim = IDENTITY;

  reset() {
    this.prev = null;
    this.last = IDENTITY;
  }

  step(g: Gray): Motion {
    const pyr = pyramid(g, LEVELS);
    const prev = this.prev;
    this.prev = pyr;
    if (!prev) return { sim: IDENTITY, ok: true, points: 0, inliers: 0, shift: 0, blind: false };
    const corners = pickCorners(prev[0]);
    if (corners.length < 8) {
      this.last = IDENTITY;
      return { sim: IDENTITY, ok: true, points: corners.length, inliers: 0, shift: 0, blind: true };
    }
    const ps: Array<[number, number]> = [];
    const qs: Array<[number, number]> = [];
    // guess from the last motion first, then from no motion; keep whichever tracks more spots
    const guesses: Sim[] = this.last === IDENTITY ? [IDENTITY] : [this.last, IDENTITY];
    let bestPs: Array<[number, number]> = [];
    let bestQs: Array<[number, number]> = [];
    for (const guess of guesses) {
      ps.length = 0;
      qs.length = 0;
      for (const [x, y] of corners) {
        const [ex, ey] = apply(guess, x, y);
        const q = trackPoint(prev, pyr, x, y, ex - x, ey - y);
        if (!q) continue;
        const back = trackPoint(pyr, prev, q[0], q[1], x - q[0], y - q[1]);
        if (!back || Math.hypot(back[0] - x, back[1] - y) > 0.6) continue;
        ps.push([x, y]);
        qs.push(q);
      }
      if (ps.length > bestPs.length) {
        bestPs = ps.slice();
        bestQs = qs.slice();
      }
      if (ps.length >= corners.length * 0.5) break;
    }
    const fit = robustSim(bestPs, bestQs, 0.4);
    const total = corners.length;
    if (!fit || fit.inliers.length < Math.max(6, 0.2 * total)) {
      this.last = IDENTITY;
      return { sim: IDENTITY, ok: false, points: total, inliers: fit ? fit.inliers.length : 0, shift: 0, blind: false };
    }
    this.last = fit.sim;
    const [cx, cy] = apply(fit.sim, g.w / 2, g.h / 2);
    return {
      sim: fit.sim,
      ok: true,
      points: total,
      inliers: fit.inliers.length,
      shift: Math.hypot(cx - g.w / 2, cy - g.h / 2),
      blind: false,
    };
  }
}
