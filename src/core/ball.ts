// Finding the ball in one frame: snapping to it where the user taps, and
// listing every ball-like spot in a frame for the tracker to choose from.
//
// Sizes come from the blob's area measured as "coverage" in linear light: a
// pixel half covered by the ball counts as half. Motion blur smears the ball
// but keeps that area, so a blurred ball still reads its true size.

import { LINEAR, Rgba } from './image';

export type Rgb = [number, number, number];

export interface BallLook {
  /** mean ball colour, linear light */
  color: Rgb;
  /** diameter in pixels where it was picked */
  d: number;
}

export interface Blob {
  x: number;
  y: number;
  /** diameter from the covered area */
  d: number;
  /** spread along and across the smear (4 × standard deviation) */
  major: number;
  minor: number;
  angle: number;
  /** 0..1, how cleanly its colour matches the ball */
  fit: number;
}

export interface Snap extends Blob {
  look: BallLook;
  /** the blob looks smeared (moving fast) or ragged */
  smeared: boolean;
  /** the blob ran into the edge of the frame */
  clipped: boolean;
}

function lin(d: Rgba['data'], p: number): Rgb {
  return [LINEAR[d[p]], LINEAR[d[p + 1]], LINEAR[d[p + 2]]];
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** Coverage of the ball colour c over background b at pixel colour i (0 = background, 1 = ball). */
function coverage(i: Rgb, b: Rgb, c: Rgb): { s: number; off: number; contrast: number } {
  const ux = c[0] - b[0];
  const uy = c[1] - b[1];
  const uz = c[2] - b[2];
  const n = ux * ux + uy * uy + uz * uz;
  const vx = i[0] - b[0];
  const vy = i[1] - b[1];
  const vz = i[2] - b[2];
  if (n < 1e-6) return { s: 0, off: Math.hypot(vx, vy, vz), contrast: 0 };
  const s = (vx * ux + vy * uy + vz * uz) / n;
  const off = Math.hypot(vx - s * ux, vy - s * uy, vz - s * uz);
  return { s, off, contrast: Math.sqrt(n) };
}

interface Moments {
  x: number;
  y: number;
  area: number;
  major: number;
  minor: number;
  angle: number;
}

function moments(ws: Float32Array, x0: number, y0: number, w: number, h: number): Moments {
  let m = 0;
  let mx = 0;
  let my = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = ws[y * w + x];
      if (v <= 0) continue;
      m += v;
      mx += v * x;
      my += v * y;
    }
  }
  if (m <= 0) return { x: x0, y: y0, area: 0, major: 0, minor: 0, angle: 0 };
  mx /= m;
  my /= m;
  let cxx = 0;
  let cyy = 0;
  let cxy = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = ws[y * w + x];
      if (v <= 0) continue;
      const dx = x - mx;
      const dy = y - my;
      cxx += v * dx * dx;
      cyy += v * dy * dy;
      cxy += v * dx * dy;
    }
  }
  cxx = cxx / m + 1 / 12;
  cyy = cyy / m + 1 / 12;
  cxy /= m;
  const tr = cxx + cyy;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - (cxx * cyy - cxy * cxy)));
  const l1 = tr / 2 + disc;
  const l2 = Math.max(1e-6, tr / 2 - disc);
  return {
    x: x0 + mx + 0.5,
    y: y0 + my + 0.5,
    area: m,
    major: 4 * Math.sqrt(l1),
    minor: 4 * Math.sqrt(l2),
    angle: 0.5 * Math.atan2(2 * cxy, cxx - cyy),
  };
}

/** Marks pixels of `mask` (w×h) that are enclosed holes, so a patterned ball still counts as solid. */
function holes(mask: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (i: number) => {
    if (!mask[i] && !outside[i]) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    const y = (i / w) | 0;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (y > 0) push(i - w);
    if (y < h - 1) push(i + w);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = !mask[i] && !outside[i] ? 1 : 0;
  return out;
}

/**
 * Marks pixels of `mask` (w×h) inside its convex hull but not in it: the dark
 * panels of a patterned ball, even where they reach the ball's edge and so
 * aren't enclosed. A ball is round, so everything inside its outline is ball.
 */
export function hullFill(mask: Uint8Array, w: number, h: number): Uint8Array {
  // the centres of each row's end pixels, then their hull (monotone chain)
  const pts: Array<[number, number]> = [];
  for (let y = 0; y < h; y++) {
    let lo = -1;
    let hi = -1;
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (lo < 0) lo = x;
      hi = x;
    }
    if (lo < 0) continue;
    pts.push([lo + 0.5, y + 0.5], [hi + 0.5, y + 0.5]);
  }
  const out = new Uint8Array(w * h);
  if (pts.length < 3) return out;
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Array<[number, number]> = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Array<[number, number]> = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  // each pixel row: where the row's centre line crosses the hull; pixels whose centres are inside
  for (let y = 0; y < h; y++) {
    const yc = y + 0.5;
    let xl = Infinity;
    let xr = -Infinity;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i];
      const b = hull[(i + 1) % hull.length];
      if ((a[1] - yc) * (b[1] - yc) > 0) continue;
      if (a[1] === b[1]) {
        xl = Math.min(xl, a[0], b[0]);
        xr = Math.max(xr, a[0], b[0]);
        continue;
      }
      const x = a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
      if (x < xl) xl = x;
      if (x > xr) xr = x;
    }
    if (!(xr >= xl)) continue;
    for (let x = Math.max(0, Math.ceil(xl - 0.5 - 1e-6)); x < Math.min(w, Math.floor(xr - 0.5 + 1e-6) + 1); x++) {
      if (!mask[y * w + x]) out[y * w + x] = 1;
    }
  }
  return out;
}

/**
 * Snap to the ball near a tap. Grows its window until the ball fits, so it
 * works for a 5-pixel ball on tv and a 300-pixel one filmed up close.
 */
export function snapBall(img: Rgba, tx: number, ty: number): Snap | null {
  const W = img.width;
  const H = img.height;
  const d = img.data;
  const reach = Math.max(6, Math.round(0.012 * Math.max(W, H)));
  let R = Math.max(24, Math.round(0.035 * Math.max(W, H)));
  for (let attempt = 0; attempt < 5; attempt++, R *= 2) {
    const x0 = Math.max(0, Math.round(tx - R));
    const y0 = Math.max(0, Math.round(ty - R));
    const x1 = Math.min(W, Math.round(tx + R));
    const y1 = Math.min(H, Math.round(ty + R));
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < 8 || h < 8) return null;
    // background: median of the window's border
    const br: number[] = [];
    const bgc: number[] = [];
    const bb: number[] = [];
    const addBorder = (x: number, y: number) => {
      const p = (y * W + x) * 4;
      br.push(LINEAR[d[p]]);
      bgc.push(LINEAR[d[p + 1]]);
      bb.push(LINEAR[d[p + 2]]);
    };
    for (let x = x0; x < x1; x += 2) {
      addBorder(x, y0);
      addBorder(x, y1 - 1);
    }
    for (let y = y0; y < y1; y += 2) {
      addBorder(x0, y);
      addBorder(x1 - 1, y);
    }
    const B: Rgb = [median(br), median(bgc), median(bb)];
    // the tap itself when it stands out from the background (a busy wall can
    // have darker spots near the ball than the ball is); otherwise the
    // strongest-contrast pixel near the tap, favouring close ones
    let best = -1;
    let cx = Math.round(tx);
    let cy = Math.round(ty);
    const at: Rgb[] = [];
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) at.push(lin(d, (Math.min(H - 1, Math.max(0, cy + j)) * W + Math.min(W - 1, Math.max(0, cx + i))) * 4));
    const tapC: Rgb = [median(at.map((c) => c[0])), median(at.map((c) => c[1])), median(at.map((c) => c[2]))];
    if (Math.hypot(tapC[0] - B[0], tapC[1] - B[1], tapC[2] - B[2]) >= 0.07) best = Infinity;
    for (let y = Math.max(y0, Math.round(ty - reach)); best < Infinity && y < Math.min(y1, Math.round(ty + reach)); y++) {
      for (let x = Math.max(x0, Math.round(tx - reach)); x < Math.min(x1, Math.round(tx + reach)); x++) {
        const c = lin(d, (y * W + x) * 4);
        const dist = Math.hypot(c[0] - B[0], c[1] - B[1], c[2] - B[2]);
        const score = dist - (0.15 * Math.hypot(x - tx, y - ty)) / reach;
        if (score > best) {
          best = score;
          cx = x;
          cy = y;
        }
      }
    }
    // ball colour: the median of the 3×3 around that pixel
    const nr: number[] = [];
    const ng: number[] = [];
    const nb: number[] = [];
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const x = Math.min(x1 - 1, Math.max(x0, cx + i));
        const y = Math.min(y1 - 1, Math.max(y0, cy + j));
        const c = lin(d, (y * W + x) * 4);
        nr.push(c[0]);
        ng.push(c[1]);
        nb.push(c[2]);
      }
    }
    let C: Rgb = [median(nr), median(ng), median(nb)];
    const contrast = Math.hypot(C[0] - B[0], C[1] - B[1], C[2] - B[2]);
    if (contrast < 0.03) return null;
    // region of pixels clearly closer to the ball than to the background
    const s = new Float32Array(w * h);
    const off = new Float32Array(w * h);
    const mask = new Uint8Array(w * h);
    const fill = () => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const k = y * w + x;
          const cv = coverage(lin(d, ((y0 + y) * W + x0 + x) * 4), B, C);
          s[k] = cv.s;
          off[k] = cv.off;
        }
      }
    };
    fill();
    const grow = () => {
      mask.fill(0);
      const start = (cy - y0) * w + (cx - x0);
      const stack = [start];
      mask[start] = 1;
      const tolOff = Math.max(0.06, 0.45 * contrast);
      let n = 0;
      while (stack.length) {
        const k = stack.pop()!;
        n++;
        const x = k % w;
        const y = (k / w) | 0;
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            const xx = x + i;
            const yy = y + j;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            const kk = yy * w + xx;
            if (mask[kk]) continue;
            if (s[kk] > 0.45 && off[kk] < tolOff) {
              mask[kk] = 1;
              stack.push(kk);
            }
          }
        }
      }
      return n;
    };
    grow();
    // refine the ball colour: the mean over the region's inside (not its rim), and grow again
    for (let round = 0; round < 2; round++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const k = y * w + x;
          if (!(mask[k] && mask[k - 1] && mask[k + 1] && mask[k - w] && mask[k + w])) continue;
          const c = lin(d, ((y0 + y) * W + x0 + x) * 4);
          r += c[0];
          g += c[1];
          b += c[2];
          n++;
        }
      }
      if (n < 3) break;
      C = [r / n, g / n, b / n];
      fill();
      grow();
    }
    // touching the window edge: the ball is bigger than the window, try again wider
    let touches = false;
    for (let x = 0; x < w && !touches; x++) touches = !!(mask[x] || mask[(h - 1) * w + x]);
    for (let y = 0; y < h && !touches; y++) touches = !!(mask[y * w] || mask[y * w + w - 1]);
    const atFrameEdge = x0 === 0 || y0 === 0 || x1 === W || y1 === H;
    if (touches && !atFrameEdge && attempt < 4) continue;
    // the dark panels of a patterned ball are ball too: fill the region's outline
    const hole = hullFill(mask, w, h);
    const solid = new Uint8Array(w * h);
    for (let k = 0; k < w * h; k++) solid[k] = mask[k] | hole[k];
    // soft weights: solid inside, partial coverage at the rim (within 2 px of the region)
    const ws = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = y * w + x;
        if (solid[k]) {
          // filled pixels on the outline itself are only partly ball
          const inner = hole[k] && x > 0 && y > 0 && x < w - 1 && y < h - 1 && solid[k - 1] && solid[k + 1] && solid[k - w] && solid[k + w];
          ws[k] = inner ? 1 : hole[k] ? Math.min(1, Math.max(0, s[k])) : Math.min(1.6, Math.max(0, s[k]));
          continue;
        }
        let near = false;
        for (let j = -2; j <= 2 && !near; j++) {
          for (let i = -2; i <= 2 && !near; i++) {
            const xx = x + i;
            const yy = y + j;
            if (xx >= 0 && yy >= 0 && xx < w && yy < h && solid[yy * w + xx]) near = true;
          }
        }
        if (near && off[k] < Math.max(0.06, 0.45 * contrast)) ws[k] = Math.min(1, Math.max(0, s[k]));
      }
    }
    const m = moments(ws, x0, y0, w, h);
    if (m.area < 1) return null;
    const dia = 2 * Math.sqrt(m.area / Math.PI);
    let fitSum = 0;
    let fitN = 0;
    for (let k = 0; k < w * h; k++) {
      if (!mask[k]) continue;
      fitSum += Math.max(0, 1 - off[k] / Math.max(0.06, 0.45 * contrast));
      fitN++;
    }
    return {
      x: m.x,
      y: m.y,
      d: dia,
      major: m.major,
      minor: m.minor,
      angle: m.angle,
      fit: fitN ? fitSum / fitN : 0,
      look: { color: C, d: dia },
      smeared: m.minor < 0.75 * m.major,
      clipped: touches,
    };
  }
  return null;
}

const NOT_READ = -9;

/** Reused buffers for scanning whole frames. */
interface Scratch {
  n: number;
  s: Float32Array;
  label: Int32Array;
}
let scratch: Scratch | null = null;
function getScratch(n: number): Scratch {
  if (!scratch || scratch.n < n) scratch = { n, s: new Float32Array(n), label: new Int32Array(n) };
  return scratch;
}

export interface FindOptions {
  look: BallLook;
  /** smallest and largest diameter worth listing */
  dmin: number;
  dmax: number;
  /** most blobs to return, best first */
  limit?: number;
}

/**
 * Every ball-like spot in a frame. The local background is a smooth version
 * of the frame, so a white ball reads the same on grass, sand or a court.
 */
export function findBlobs(img: Rgba, opt: FindOptions): Blob[] {
  const W = img.width;
  const H = img.height;
  const d = img.data;
  const C = opt.look.color;
  const bs = Math.max(24, Math.min(128, Math.round(4 * opt.dmax)));
  const bw = Math.ceil(W / bs);
  const bh = Math.ceil(H / bs);
  // block means of the linear colour
  const bm = new Float32Array(bw * bh * 3);
  const bn = new Float32Array(bw * bh);
  for (let y = 0; y < H; y += 2) {
    const by = (y / bs) | 0;
    for (let x = 0; x < W; x += 2) {
      const p = (y * W + x) * 4;
      const k = by * bw + ((x / bs) | 0);
      bm[3 * k] += LINEAR[d[p]];
      bm[3 * k + 1] += LINEAR[d[p + 1]];
      bm[3 * k + 2] += LINEAR[d[p + 2]];
      bn[k]++;
    }
  }
  for (let k = 0; k < bw * bh; k++) {
    bm[3 * k] /= bn[k];
    bm[3 * k + 1] /= bn[k];
    bm[3 * k + 2] /= bn[k];
  }
  // bilinear weights between block centres, per column and per row
  const colI = new Int32Array(W);
  const colI1 = new Int32Array(W);
  const colA = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const fx = Math.max(0, Math.min(bw - 1.0001, x / bs - 0.5));
    colI[x] = fx | 0;
    colI1[x] = Math.min(bw - 1, (fx | 0) + 1);
    colA[x] = fx - (fx | 0);
  }
  const rowI = new Int32Array(H);
  const rowI1 = new Int32Array(H);
  const rowA = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    const fy = Math.max(0, Math.min(bh - 1.0001, y / bs - 0.5));
    rowI[y] = fy | 0;
    rowI1[y] = Math.min(bh - 1, (fy | 0) + 1);
    rowA[y] = fy - (fy | 0);
  }
  const c0 = C[0];
  const c1 = C[1];
  const c2 = C[2];
  /** exact coverage at a pixel against the smooth local background; 0 if the colour is off */
  const exact = (x: number, y: number): number => {
    const p = (y * W + x) * 4;
    const ax = colA[x];
    const ay = rowA[y];
    const k00 = 3 * (rowI[y] * bw + colI[x]);
    const k01 = 3 * (rowI[y] * bw + colI1[x]);
    const k10 = 3 * (rowI1[y] * bw + colI[x]);
    const k11 = 3 * (rowI1[y] * bw + colI1[x]);
    const w00 = (1 - ax) * (1 - ay);
    const w01 = ax * (1 - ay);
    const w10 = (1 - ax) * ay;
    const w11 = ax * ay;
    const b0 = bm[k00] * w00 + bm[k01] * w01 + bm[k10] * w10 + bm[k11] * w11;
    const b1 = bm[k00 + 1] * w00 + bm[k01 + 1] * w01 + bm[k10 + 1] * w10 + bm[k11 + 1] * w11;
    const b2 = bm[k00 + 2] * w00 + bm[k01 + 2] * w01 + bm[k10 + 2] * w10 + bm[k11 + 2] * w11;
    const ux0 = c0 - b0;
    const ux1 = c1 - b1;
    const ux2 = c2 - b2;
    const n = ux0 * ux0 + ux1 * ux1 + ux2 * ux2;
    if (n < 1e-6) return 0;
    const v0 = LINEAR[d[p]] - b0;
    const v1 = LINEAR[d[p + 1]] - b1;
    const v2 = LINEAR[d[p + 2]] - b2;
    const cov = (v0 * ux0 + v1 * ux1 + v2 * ux2) / n;
    const o0 = v0 - cov * ux0;
    const o1 = v1 - cov * ux1;
    const o2 = v2 - cov * ux2;
    const off2 = o0 * o0 + o1 * o1 + o2 * o2;
    const tol = Math.max(0.06, 0.45 * Math.sqrt(n));
    return off2 > tol * tol ? 0 : cov;
  };
  // per block: direction from background to ball, for a quick first look
  const ux = new Float32Array(bw * bh * 3);
  const okBlock = new Uint8Array(bw * bh);
  for (let k = 0; k < bw * bh; k++) {
    const vx = C[0] - bm[3 * k];
    const vy = C[1] - bm[3 * k + 1];
    const vz = C[2] - bm[3 * k + 2];
    const n = vx * vx + vy * vy + vz * vz;
    if (n < 0.03 * 0.03) continue;
    okBlock[k] = 1;
    ux[3 * k] = vx / n;
    ux[3 * k + 1] = vy / n;
    ux[3 * k + 2] = vz / n;
  }
  const sc = getScratch(W * H);
  const s = sc.s;
  const label = sc.label;
  // NOT_READ: skipped by the quick look; worked out properly if it turns out to border a blob
  s.fill(NOT_READ, 0, W * H);
  label.fill(0, 0, W * H);
  // quick look on every other pixel both ways; where something ball-coloured shows,
  // read the pixels around it exactly (a ball of 3 px or more always covers a sampled pixel)
  const hit = new Uint8Array(Math.ceil(W / 2) * Math.ceil(H / 2));
  const hw = Math.ceil(W / 2);
  for (let y = 0; y < H; y += 2) {
    const by = (y / bs) | 0;
    for (let bx = 0; bx < bw; bx++) {
      const k = by * bw + bx;
      if (!okBlock[k]) continue;
      const m0 = bm[3 * k];
      const m1 = bm[3 * k + 1];
      const m2 = bm[3 * k + 2];
      const u0 = ux[3 * k];
      const u1 = ux[3 * k + 1];
      const u2 = ux[3 * k + 2];
      const e0 = c0 - m0;
      const e1 = c1 - m1;
      const e2 = c2 - m2;
      const tol = Math.max(0.08, 0.55 * Math.sqrt(e0 * e0 + e1 * e1 + e2 * e2));
      const tol2 = tol * tol;
      const xEnd = Math.min(W, (bx + 1) * bs);
      for (let x = bx * bs; x < xEnd; x += 2) {
        const p = (y * W + x) * 4;
        const v0 = LINEAR[d[p]] - m0;
        const v1 = LINEAR[d[p + 1]] - m1;
        const v2 = LINEAR[d[p + 2]] - m2;
        const q = v0 * u0 + v1 * u1 + v2 * u2;
        if (q < 0.15) continue;
        // and roughly the ball's colour, not just brighter
        const o0 = v0 - q * e0;
        const o1 = v1 - q * e1;
        const o2 = v2 - q * e2;
        if (o0 * o0 + o1 * o1 + o2 * o2 > tol2) continue;
        hit[(y >> 1) * hw + (x >> 1)] = 1;
      }
    }
  }
  for (let hy = 0; hy < Math.ceil(H / 2); hy++) {
    for (let hx = 0; hx < hw; hx++) {
      if (!hit[hy * hw + hx]) continue;
      const ya = Math.max(0, 2 * hy - 1);
      const yb = Math.min(H - 1, 2 * hy + 2);
      const xa = Math.max(0, 2 * hx - 1);
      const xb = Math.min(W - 1, 2 * hx + 2);
      for (let y = ya; y <= yb; y++) {
        for (let x = xa; x <= xb; x++) {
          const i = y * W + x;
          if (s[i] === NOT_READ) s[i] = exact(x, y);
        }
      }
    }
  }
  // connected regions of pixels mostly covered by something ball-coloured
  const maxArea = 4 * Math.PI * (opt.dmax / 2) ** 2 + 12 * opt.dmax * opt.dmax;
  const minArea = Math.max(1, 0.5 * Math.PI * (opt.dmin / 2) ** 2);
  const out: Blob[] = [];
  const stack: number[] = [];
  let next = 1;
  for (let i = 0; i < W * H; i++) {
    if (s[i] < 0.4 || label[i]) continue;
    const id = next++;
    label[i] = id;
    stack.length = 0;
    stack.push(i);
    let n = 0;
    let minx = W;
    let miny = H;
    let maxx = 0;
    let maxy = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    while (stack.length) {
      const k = stack.pop()!;
      n++;
      const x = k % W;
      const y = (k / W) | 0;
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
      if (x < minx) minx = x;
      if (x > maxx) maxx = x;
      if (y < miny) miny = y;
      if (y > maxy) maxy = y;
      if (x > 0 && !label[k - 1] && s[k - 1] >= 0.4) {
        label[k - 1] = id;
        stack.push(k - 1);
      }
      if (x < W - 1 && !label[k + 1] && s[k + 1] >= 0.4) {
        label[k + 1] = id;
        stack.push(k + 1);
      }
      if (y > 0 && !label[k - W] && s[k - W] >= 0.4) {
        label[k - W] = id;
        stack.push(k - W);
      }
      if (y < H - 1 && !label[k + W] && s[k + W] >= 0.4) {
        label[k + W] = id;
        stack.push(k + W);
      }
    }
    // too big, or too long for any smear: lines, shirts, boards
    const span = 12 * opt.dmax + 4;
    if (n > maxArea || maxx - minx > span || maxy - miny > span) continue;
    {
      // cheap shape check on the bare pixels before measuring properly
      const mx = sx / n;
      const my = sy / n;
      const cxx = sxx / n - mx * mx + 1 / 12;
      const cyy = syy / n - my * my + 1 / 12;
      const cxy = sxy / n - mx * my;
      const tr = cxx + cyy;
      const lmin = Math.max(1e-6, tr / 2 - Math.sqrt(Math.max(0, (tr * tr) / 4 - (cxx * cyy - cxy * cxy))));
      const dBin = 2 * Math.sqrt(n / Math.PI);
      const across = (4 * Math.sqrt(lmin)) / dBin;
      if (across < 0.4 || dBin > 1.4 * opt.dmax + 2) continue;
    }
    // a blob that is mostly faint pixels can still be a smeared ball; size check comes after the soft area
    const pad = 3;
    const x0 = Math.max(0, minx - pad);
    const y0 = Math.max(0, miny - pad);
    const x1 = Math.min(W - 1, maxx + pad);
    const y1 = Math.min(H - 1, maxy + pad);
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (label[(y0 + y) * W + x0 + x] === id) mask[y * w + x] = 1;
      }
    }
    // patterned balls: their dark panels count, enclosed or at the edge, as long
    // as filling the outline doesn't turn some other shape into a ball (a
    // classic black-and-white ball is about a third dark)
    let hole = w >= 8 && h >= 8 ? holes(mask, w, h) : null;
    if (w >= 5 && h >= 5) {
      const hull = hullFill(mask, w, h);
      let added = 0;
      for (let k = 0; k < w * h; k++) added += hull[k];
      if (added <= 0.6 * n) hole = hull;
    }
    const ws = new Float32Array(w * h);
    let fitSum = 0;
    let fitN = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = y * w + x;
        let v = s[(y0 + y) * W + x0 + x];
        if (v === NOT_READ) v = exact(x0 + x, y0 + y);
        if (mask[k]) {
          // not capped at 1: against the ball's mean colour, bright and shaded sides average out
          ws[k] = Math.min(1.6, v);
          fitSum += Math.min(1, v);
          fitN++;
        } else if (hole && hole[k]) {
          // filled pixels on the outline itself are only partly ball
          const inner = x > 0 && y > 0 && x < w - 1 && y < h - 1 && (mask[k - 1] || hole[k - 1]) && (mask[k + 1] || hole[k + 1]) && (mask[k - w] || hole[k - w]) && (mask[k + w] || hole[k + w]);
          ws[k] = inner ? 1 : Math.min(1, Math.max(0, v));
        } else if (v > 0.03) {
          // faint rim and smear tails: only within 2 px of the blob and not someone else's pixel
          const lab = label[(y0 + y) * W + x0 + x];
          if (lab && lab !== id) continue;
          let near = false;
          for (let j = -2; j <= 2 && !near; j++) {
            for (let i = -2; i <= 2 && !near; i++) {
              const xx = x + i;
              const yy = y + j;
              if (xx >= 0 && yy >= 0 && xx < w && yy < h && mask[yy * w + xx]) near = true;
            }
          }
          if (near) ws[k] = Math.min(1, v);
        }
      }
    }
    const m = moments(ws, x0, y0, w, h);
    if (m.area < minArea) continue;
    const areaD = 2 * Math.sqrt(m.area / Math.PI);
    // a smeared ball is as wide as the ball across the smear; other shapes aren't.
    // Its covered area should match too, but real cameras often smear brighter
    // than the ball is (long shutter, frame blending), so across the smear is
    // the better size for a streak.
    const smear = m.major > 1.6 * m.minor && m.minor > 0.55 * areaD && m.minor < areaD;
    const dia = smear ? m.minor : areaD;
    if (dia < opt.dmin || dia > opt.dmax) continue;
    const across = m.minor / areaD;
    if (across < 0.55 || across > 1.6) continue;
    if (m.major > 12 * dia + 4) continue;
    const solid = fitN ? fitSum / fitN : 0;
    out.push({
      x: m.x,
      y: m.y,
      d: dia,
      major: m.major,
      minor: m.minor,
      angle: m.angle,
      fit: Math.max(0, Math.min(1, solid * (1 - Math.min(1, Math.abs(Math.log(smear ? 1 : across)))))),
    });
  }
  out.sort((a, b) => b.fit - a.fit);
  return out.slice(0, opt.limit ?? 400);
}
