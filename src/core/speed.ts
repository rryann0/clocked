// From a ball path (in stage pixels) to speeds in metres per second, shot by
// shot, each with an honest ± and a good/rough call that says why.
//
// Scale: the ball's own size says how many metres a pixel is *at the ball*.
// It's read in every frame and smoothed over the flight; if the ball grows or
// shrinks, it's moving toward or away from the camera, which a flat video only
// half sees. A distance the user marked sharpens the scale when it agrees.

import type { BallAt } from './track';

export interface SpeedFrame {
  t: number;
  seg: number;
  /** the camera's pan this frame, full-size pixels; NaN when it couldn't be followed */
  pan: number;
}

export interface Mark {
  /** the mark's length in stage pixels of its stretch */
  stagePx: number;
  metres: number;
  seg: number;
}

export interface SpeedInput {
  frames: SpeedFrame[];
  ball: Array<BallAt | null>;
  ballMetres: number;
  /** stage width in pixels (the frame width) */
  width: number;
  height: number;
  marks: Mark[];
}

export interface SpeedPoint {
  frame: number;
  t: number;
  /** m/s */
  v: number;
  /** 1 standard deviation, m/s */
  sd: number;
}

export type Verdict = 'good' | 'rough';

export interface Flight {
  seg: number;
  start: number;
  end: number;
  points: SpeedPoint[];
  /** frames between start and end where the ball was seen */
  seen: number;
  frames: number;
  top: SpeedPoint;
  first: SpeedPoint;
  last: SpeedPoint;
  /** ± for the top speed, m/s (about 2 standard deviations) */
  plusMinus: number;
  verdict: Verdict;
  why: string;
  depth: 'side' | 'toward' | 'away';
  /** share of the speed that comes from moving toward/away from the camera, 0..1 */
  depthShare: number;
  shot: boolean;
  /** shot number, 1-based, when it's a shot */
  n: number;
  /** pixels the ball spans here (for the "tiny ball" warning) */
  ballPx: number;
  markAgrees: boolean | null;
  /** found by itself, not followed from a tap */
  self: boolean;
}

export interface SpeedResult {
  flights: Flight[];
  shots: Flight[];
  /** per frame: speed now (m/s) if inside a flight */
  now: Array<SpeedPoint | null>;
}

const W_KINK = 3;
/** faster than any ball has been hit, thrown or kicked (m/s): a jump in the path, not a shot */
const V_LIMIT = 75;

/** Least squares a + b·τ (+ c·τ²) around t0. Returns value, slope and the slope's variance factor. */
export function localFit(ts: number[], ys: number[], t0: number, quad: boolean) {
  const n = ts.length;
  const m = quad && n >= 4 ? 3 : 2;
  const A = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const r = [0, 0, 0];
  for (let k = 0; k < n; k++) {
    const tau = ts[k] - t0;
    const row = [1, tau, tau * tau];
    for (let i = 0; i < m; i++) {
      r[i] += row[i] * ys[k];
      for (let j = 0; j < m; j++) A[i * 3 + j] += row[i] * row[j];
    }
  }
  const inv = invert(A, m);
  if (!inv) return null;
  const coef = [0, 0, 0];
  for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) coef[i] += inv[i * 3 + j] * r[j];
  return { a: coef[0], b: coef[1], c: coef[2], varB: inv[4], varA: inv[0], m };
}

function invert(A: number[], m: number): number[] | null {
  if (m === 2) {
    const det = A[0] * A[4] - A[1] * A[3];
    if (Math.abs(det) < 1e-12) return null;
    return [A[4] / det, -A[1] / det, 0, -A[3] / det, A[0] / det, 0, 0, 0, 0];
  }
  const [a, b, c, d, e, f, g, h, i] = A;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-18) return null;
  return [
    (e * i - f * h) / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    (f * g - d * i) / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    (d * h - e * g) / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
}

/** Line fit with a few rounds of down-weighting outliers. */
export function robustLine(ts: number[], ys: number[]) {
  const n = ts.length;
  let w = new Array(n).fill(1);
  let a = 0;
  let b = 0;
  let sd = 0;
  let varA = 0;
  let varB = 0;
  let tm = 0;
  for (let round = 0; round < 4; round++) {
    let sw = 0;
    tm = 0;
    let ym = 0;
    for (let k = 0; k < n; k++) {
      sw += w[k];
      tm += w[k] * ts[k];
      ym += w[k] * ys[k];
    }
    tm /= sw;
    ym /= sw;
    let stt = 0;
    let sty = 0;
    for (let k = 0; k < n; k++) {
      stt += w[k] * (ts[k] - tm) ** 2;
      sty += w[k] * (ts[k] - tm) * (ys[k] - ym);
    }
    b = stt > 1e-12 ? sty / stt : 0;
    a = ym; // value at tm
    const res = ts.map((t, k) => ys[k] - (a + b * (t - tm)));
    const mad = median(res.map(Math.abs)) * 1.4826 || 1e-9;
    sd = mad;
    w = res.map((r) => {
      const u = Math.abs(r) / (2 * mad);
      return u <= 1 ? 1 : 1 / u;
    });
    const sw2 = w.reduce((s, x) => s + x, 0);
    varA = (sd * sd) / Math.max(1, sw2);
    varB = stt > 1e-12 ? (sd * sd) / stt : 0;
  }
  return { at: (t: number) => a + b * (t - tm), b, sd, varA, varB, tm };
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = xs.slice().sort((p, q) => p - q);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

interface Pt {
  frame: number;
  t: number;
  X: number;
  Y: number;
  D: number;
  self?: boolean;
}

/** Split a run of seen points where the velocity jumps: kicks, bounces, catches. */
export function splitAtKicks(pts: Pt[]): Pt[][] {
  const n = pts.length;
  if (n < 5) return [pts];
  // position noise from second differences
  const sec: number[] = [];
  for (let k = 1; k < n - 1; k++) {
    const ex = pts[k + 1].X - 2 * pts[k].X + pts[k - 1].X;
    const ey = pts[k + 1].Y - 2 * pts[k].Y + pts[k - 1].Y;
    sec.push(Math.hypot(ex, ey) / Math.sqrt(6));
  }
  const noise = Math.max(0.3, median(sec) * 1.2);
  const score: number[] = new Array(n).fill(0);
  // windows shrink near the ends (down to 3 points), so a short burst before a stop still splits off
  for (let j = 2; j < n - 2; j++) {
    const L = pts.slice(Math.max(0, j - W_KINK), j + 1);
    const R = pts.slice(j, Math.min(n, j + W_KINK + 1));
    const vl = velocity(L);
    const vr = velocity(R);
    if (!vl || !vr) continue;
    const dv = Math.hypot(vr[0] - vl[0], vr[1] - vl[1]);
    const span = Math.min(L[L.length - 1].t - L[0].t, R[R.length - 1].t - R[0].t);
    const sdV = (noise / Math.max(span, 1e-3)) * Math.sqrt(12 / (Math.min(L.length, R.length) + 1));
    // against the slower side, so a kick from still peaks right at the kick
    const thresh = 6 * sdV + 0.3 * Math.min(Math.hypot(vl[0], vl[1]), Math.hypot(vr[0], vr[1]));
    score[j] = dv / thresh;
  }
  const cuts: number[] = [];
  for (let j = 2; j < n - 2; j++) {
    if (score[j] <= 1) continue;
    let peak = true;
    for (let k = Math.max(0, j - W_KINK); k <= Math.min(n - 1, j + W_KINK); k++) {
      if (score[k] > score[j] || (score[k] === score[j] && k < j)) peak = false;
    }
    if (peak) cuts.push(j);
  }
  if (!cuts.length) return [pts];
  const out: Pt[][] = [];
  let from = 0;
  for (const j of cuts) {
    // the split that lets a straight line explain both sides best
    let best = j;
    let bestErr = Infinity;
    for (let c = Math.max(from + 1, j - 3); c <= Math.min(n - 1, j + 3); c++) {
      // windows long enough that a still stretch can't pass for both sides
      const err = lineError(pts.slice(Math.max(from, c - 2 * W_KINK - 1), c)) + lineError(pts.slice(c, c + 2 * W_KINK + 1));
      if (err < bestErr) {
        bestErr = err;
        best = c;
      }
    }
    out.push(pts.slice(from, best));
    from = best;
  }
  out.push(pts.slice(from));
  return out.filter((p) => p.length > 0);
}

/** Sum of squared misses of a straight-line (steady speed) fit. */
function lineError(p: Pt[]): number {
  if (p.length < 3) return 0;
  const ts = p.map((q) => q.t);
  const fx = localFit(ts, p.map((q) => q.X), ts[0], false);
  const fy = localFit(ts, p.map((q) => q.Y), ts[0], false);
  if (!fx || !fy) return 0;
  let e = 0;
  for (const q of p) {
    e += (fx.a + fx.b * (q.t - ts[0]) - q.X) ** 2 + (fy.a + fy.b * (q.t - ts[0]) - q.Y) ** 2;
  }
  return e;
}

function velocity(p: Pt[]): [number, number] | null {
  const ts = p.map((q) => q.t);
  const fx = localFit(ts, p.map((q) => q.X), ts[0], false);
  const fy = localFit(ts, p.map((q) => q.Y), ts[0], false);
  if (!fx || !fy) return null;
  return [fx.b, fy.b];
}

export interface FocalRange {
  lo: number;
  mid: number;
  hi: number;
}

/** Focal length in pixels: unknown, so a likely value and a believable range (about 26° to 64° across). */
export function focalRange(width: number): FocalRange {
  return { lo: 0.8 * width, mid: 1.2 * width, hi: 2.2 * width };
}

export function measureSpeeds(inp: SpeedInput): SpeedResult {
  const { frames, ball, ballMetres } = inp;
  const fps = (() => {
    const dts: number[] = [];
    for (let i = 1; i < frames.length; i++) if (frames[i].t > frames[i - 1].t) dts.push(frames[i].t - frames[i - 1].t);
    return dts.length ? 1 / median(dts) : 30;
  })();
  const maxGap = Math.max(3, Math.round(0.12 * fps));
  const runs: Pt[][] = [];
  let cur: Pt[] = [];
  for (let i = 0; i < frames.length; i++) {
    const b = ball[i];
    if (!b || !b.seen) continue;
    const last = cur[cur.length - 1];
    // a new stretch, a long gap, or a sudden change of size (the path moved onto something else)
    const jump = last && (b.D / last.D > 1.6 || last.D / b.D > 1.6);
    if (last && (frames[last.frame].seg !== frames[i].seg || i - last.frame > maxGap || jump)) {
      runs.push(cur);
      cur = [];
    }
    cur.push({ frame: i, t: frames[i].t, X: b.X, Y: b.Y, D: b.D, self: !!b.self });
  }
  if (cur.length) runs.push(cur);

  const flights: Flight[] = [];
  const now: Array<SpeedPoint | null> = new Array(frames.length).fill(null);
  const f = focalRange(inp.width);
  const cx = inp.width / 2;
  const cy = inp.height / 2;

  for (const run of runs) {
    for (const pts of splitAtKicks(run)) {
      if (pts.length < 3) continue;
      const seg = frames[pts[0].frame].seg;
      const ts = pts.map((p) => p.t);
      const span = ts[ts.length - 1] - ts[0];
      // the ball's size over the flight, as 1/size (grows linearly when it moves at steady speed in depth)
      const inv = pts.map((p) => 1 / p.D);
      const line = pts.length >= 5 && span > 0.06 ? robustLine(ts, inv) : null;
      const invMed = median(inv);
      const invAt = (t: number) => (line ? line.at(t) : invMed);
      // is the change in size real? (more than 2.5 standard errors)
      const slope = line ? line.b : 0;
      const slopeSd = line ? Math.sqrt(line.varB) : 0;
      const depthReal = line !== null && Math.abs(slope) > 2.5 * slopeSd && Math.abs(slope) * span > 0.06 * invMed;
      // relative error of the size-based scale: spread of sizes / √n, plus a floor for systematic error
      const relSizeSd = line ? Math.sqrt(line.varA) / invMed : 0.15;
      let scaleK = 1;
      let relScaleSd = Math.hypot(relSizeSd, 0.025);
      let markAgrees: boolean | null = null;
      const mark = inp.marks.find((m) => m.seg === seg);
      if (mark && mark.stagePx > 4) {
        const mBall = ballMetres * invMed;
        const mMark = mark.metres / mark.stagePx;
        const varB = relScaleSd ** 2;
        const varM = (1.5 / mark.stagePx) ** 2 + 0.04 ** 2;
        const diff = Math.log(mMark / mBall);
        markAgrees = Math.abs(diff) < Math.max(0.1, 3 * Math.sqrt(varB + varM));
        if (markAgrees) {
          const comb = (Math.log(mBall) / varB + Math.log(mMark) / varM) / (1 / varB + 1 / varM);
          scaleK = Math.exp(comb) / mBall;
          relScaleSd = Math.sqrt(1 / (1 / varB + 1 / varM));
        }
      }
      const mAt = (t: number) => ballMetres * invAt(t) * scaleK;
      const Xm = pts.map((p) => (p.X - cx) * mAt(p.t));
      const Ym = pts.map((p) => (p.Y - cy) * mAt(p.t));
      // depth speed for a focal length, m/s (positive: moving away)
      const vz = (focal: number) => (depthReal ? focal * ballMetres * scaleK * slope : 0);
      const k = Math.min(pts.length, Math.max(5, Math.round(0.14 * fps) | 1));
      // pooled residual of a local fit, in metres
      const resid: number[] = [];
      const lat: Array<{ vx: number; vy: number; varB: number }> = [];
      for (let i = 0; i < pts.length; i++) {
        let lo = Math.max(0, i - (k >> 1));
        const hi = Math.min(pts.length, lo + k);
        lo = Math.max(0, hi - k);
        const tw = ts.slice(lo, hi);
        const fx = localFit(tw, Xm.slice(lo, hi), ts[i], true);
        const fy = localFit(tw, Ym.slice(lo, hi), ts[i], true);
        if (!fx || !fy) {
          lat.push({ vx: 0, vy: 0, varB: Infinity });
          continue;
        }
        lat.push({ vx: fx.b, vy: fy.b, varB: fx.varB });
        if (fx.m === 3 && hi - lo > 3) {
          resid.push(Math.abs(fx.a - Xm[i]), Math.abs(fy.a - Ym[i]));
        }
      }
      const posSd = Math.max(resid.length >= 4 ? median(resid) * 1.4826 * 1.3 : 0, 0.3 * mAt(ts[0]));
      const zMid = vz(f.mid);
      const points: SpeedPoint[] = pts.map((p, i) => {
        const v = Math.hypot(lat[i].vx, lat[i].vy, zMid);
        const sd = posSd * Math.sqrt(isFinite(lat[i].varB) ? lat[i].varB : 1 / (span * span || 1));
        return { frame: p.frame, t: p.t, v, sd };
      });
      let top = points[0];
      for (const p of points) if (p.v > top.v) top = p;
      const ti = points.indexOf(top);
      const vLat = Math.hypot(lat[ti].vx, lat[ti].vy);
      // how much the unknown focal length moves the answer
      let depthSpread: number;
      if (depthReal) {
        const vLo = Math.hypot(vLat, vz(f.lo));
        const vHi = Math.hypot(vLat, vz(f.hi));
        depthSpread = (vHi - vLo) / 2;
      } else {
        const zBound = f.mid * ballMetres * scaleK * 2 * slopeSd;
        depthSpread = line ? Math.hypot(vLat, zBound) - vLat : 0.08 * vLat;
      }
      const pans = pts.map((p) => frames[p.frame].pan);
      const lostCamera = pans.some((x) => Number.isNaN(x));
      const panning = pans.some((x) => x > 1);
      const camRel = lostCamera ? 0.05 : panning ? 0.015 : 0.005;
      const sdTotal = Math.sqrt(top.sd ** 2 + (relScaleSd * top.v) ** 2 + (depthSpread / 2) ** 2 + (camRel * top.v) ** 2);
      const plusMinus = Math.max(2 * sdTotal, 0.02 * top.v, 0.1);
      const startF = pts[0].frame;
      const endF = pts[pts.length - 1].frame;
      const framesIn = endF - startF + 1;
      const depthShare = top.v > 0 ? Math.abs(zMid) / top.v : 0;
      const depth: Flight['depth'] = depthShare < 0.25 ? 'side' : zMid < 0 ? 'toward' : 'away';
      const ballPx = 1 / invMed;
      for (const p of points) now[p.frame] = p;
      // fill frames inside the flight where the ball wasn't seen, for the "now" readout
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        for (let fr = a.frame + 1; fr < b.frame; fr++) {
          const u = (frames[fr].t - a.t) / (b.t - a.t || 1);
          now[fr] = { frame: fr, t: frames[fr].t, v: a.v + (b.v - a.v) * u, sd: Math.max(a.sd, b.sd) };
        }
      }
      flights.push({
        seg,
        start: startF,
        end: endF,
        points,
        seen: pts.length,
        frames: framesIn,
        top,
        first: points[0],
        last: points[points.length - 1],
        plusMinus,
        verdict: 'good',
        why: '',
        depth,
        depthShare,
        shot: false,
        n: 0,
        ballPx,
        markAgrees,
        self: pts.filter((p) => p.self).length > pts.length / 2,
      });
    }
  }
  // a flight is only a shot when it really flew: fast for a few frames, not one
  // jump onto something else; no faster than any ball goes; and a number, not noise
  // (and a speed that's mostly toward or away from the camera needs a long, clean run of sizes)
  const real = (fl: Flight) =>
    fl.points.filter((p) => p.v >= 0.5 * fl.top.v).length >= 4 &&
    fl.top.v <= V_LIMIT &&
    fl.plusMinus <= fl.top.v &&
    !(fl.depthShare > 0.5 && fl.seen < 8);
  // which flights are shots: quick enough, long enough, and not dwarfed by the clip's fastest
  const fastest = Math.max(0, ...flights.filter(real).map((fl) => fl.top.v));
  const shots: Flight[] = [];
  for (const fl of flights) {
    fl.shot = fl.seen >= 4 && real(fl) && fl.top.v >= Math.max(4.2, 0.2 * fastest);
    if (fl.shot) {
      shots.push(fl);
      fl.n = shots.length;
    }
    if (fl.shot) judge(fl, inp.marks.some((m) => m.seg === fl.seg));
  }
  return { flights, shots, now };
}

/**
 * The shot to show first: the fastest good read; with none, the surest rough
 * one (followed from a tap before found by itself, then the narrowest ±).
 */
export function headlineShot(shots: Flight[]): Flight | null {
  const good = shots.filter((s) => s.verdict === 'good').sort((a, b) => b.top.v - a.top.v);
  if (good.length) return good[0];
  const rough = shots.slice().sort((a, b) => Number(a.self) - Number(b.self) || a.plusMinus / a.top.v - b.plusMinus / b.top.v);
  return rough[0] ?? null;
}

/** good read or rough, and the one plain reason that matters most. */
function judge(fl: Flight, hasMark: boolean) {
  const rel = fl.plusMinus / Math.max(fl.top.v, 0.1);
  const lost = fl.frames - fl.seen;
  const reasons: Array<[number, string]> = [];
  if (fl.depth === 'toward') reasons.push([3, 'the ball comes at the camera, so a flat video only sees part of its speed']);
  if (fl.depth === 'away') reasons.push([3, 'the ball goes away from the camera, so a flat video only sees part of its speed']);
  if (fl.markAgrees === false) reasons.push([2.5, "the ball's size and your marked distance disagree; check the dots"]);
  if (fl.self) reasons.push([2.2, 'it picked the ball up again by itself after the camera cut or swung away, so it may not be the ball. tap it here to be sure']);
  if (lost > 0.3 * fl.frames) reasons.push([2, `the ball was lost for ${lost} of ${fl.frames} frames`]);
  if (fl.seen < 5) reasons.push([1.5, `only ${fl.seen} frames of flight`]);
  if (fl.ballPx < 5 && !hasMark) reasons.push([1.2, `the ball is only ${fl.ballPx.toFixed(1)} px wide, so its size is hard to read. marking a distance would help`]);
  if (rel > 0.1) reasons.push([1, 'the path is jumpy, so the number could be off']);
  reasons.sort((a, b) => b[0] - a[0]);
  if (reasons.length) {
    fl.verdict = 'rough';
    fl.why = reasons[0][1];
    return;
  }
  fl.verdict = 'good';
  const parts = [
    fl.depth === 'side' ? 'side-on to the camera' : '',
    lost === 0 ? `ball seen in all ${fl.frames} frames of the flight` : `ball seen in ${fl.seen} of ${fl.frames} frames`,
    fl.markAgrees ? 'both scales agree' : 'its size reads steady',
  ].filter(Boolean);
  fl.why = parts.slice(0, -1).join(', ') + ', and ' + parts[parts.length - 1];
}
