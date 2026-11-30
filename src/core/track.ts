// Linking ball candidates frame to frame into one path per camera shot.
//
// Positions are moved into "stage" coordinates first: the first frame of each
// stretch between cuts, with the camera's pan and zoom taken out. A small beam
// search keeps a handful of guesses alive at once, so a kick (the ball jumping
// from still to fast), a frame where the ball is hidden, or a white sock near
// the ball doesn't derail it.

import type { Blob } from './ball';
import { apply, invert, Sim, zoomOf } from './camera';

export interface LinkFrame {
  t: number;
  /** stretch between cuts this frame belongs to */
  seg: number;
  /** this frame's pixels → stage coordinates */
  H: Sim;
  blobs: Blob[];
}

export interface Anchor {
  frame: number;
  x: number;
  y: number;
  d: number;
  /** placed by the user (a tap), rather than found */
  user: boolean;
}

export interface BallAt {
  frame: number;
  /** seen in this frame, or only guessed from the frames around it */
  seen: boolean;
  /** frame pixels */
  x: number;
  y: number;
  d: number;
  /** stage coordinates */
  X: number;
  Y: number;
  D: number;
  /** which anchor's search found it */
  from: number;
  /** found by itself (no tap in this stretch), so less sure it's the ball */
  self?: boolean;
}

export interface LinkOptions {
  /** the ball's real size in metres, to bound how far it can go in one frame */
  ballMetres: number;
  /** the ball's diameter (frame pixels) where the user picked it */
  pickD: number;
  /** fastest believable ball, m/s */
  vmax?: number;
  /** frame area in pixels, for how crowded a frame is with look-alikes */
  area: number;
  /** for debugging: sees the beam after each frame */
  trace?: (frame: number, beam: Array<{ cost: number; X: number; Y: number; VX: number; VY: number; miss: number; pending: boolean }>) => void;
}

interface Node {
  frame: number;
  blob: number; // -1: not seen (coasting)
  X: number;
  Y: number;
  D: number;
  parent: Node | null;
}

interface Hyp {
  cost: number;
  X: number;
  Y: number;
  VX: number;
  VY: number;
  D: number;
  /** frames since last seen */
  miss: number;
  lastX: number;
  lastY: number;
  lastT: number;
  node: Node;
  /** a sudden change of path waiting to be confirmed: the new path must trace back to here */
  kick: { X: number; Y: number; vx: number; vy: number; t: number; dt: number; pts: Array<[number, number, number]> } | null;
}

const P_DETECT = 0.85;
const KICK_SHARE = 0.02;
/** matched points needed after a kick before checking it */
const KICK_CHECK = 3;

/**
 * A kick (or a stop, or a bounce) changes the ball's speed, not its place: the
 * path it was on and the new path must meet somewhere between the last
 * sighting and the first new one. Fit a line through the points since, run
 * the old path forward, and check they come close.
 */
function kickHolds(k: NonNullable<Hyp['kick']>, D: number): boolean {
  const n = k.pts.length;
  let tm = 0;
  let xm = 0;
  let ym = 0;
  for (const [t, x, y] of k.pts) {
    tm += t / n;
    xm += x / n;
    ym += y / n;
  }
  let stt = 0;
  let stx = 0;
  let sty = 0;
  for (const [t, x, y] of k.pts) {
    stt += (t - tm) ** 2;
    stx += (t - tm) * (x - xm);
    sty += (t - tm) * (y - ym);
  }
  const vx = stt > 0 ? stx / stt : 0;
  const vy = stt > 0 ? sty / stt : 0;
  const t0 = k.t - k.dt;
  const t1 = k.pts[0][0];
  let best = Infinity;
  for (let s = 0; s <= 16; s++) {
    const t = t0 + ((t1 - t0) * s) / 16;
    const ox = k.X + k.vx * Math.max(0, t - k.t);
    const oy = k.Y + k.vy * Math.max(0, t - k.t);
    const nx = xm + vx * (t - tm);
    const ny = ym + vy * (t - tm);
    best = Math.min(best, Math.hypot(ox - nx, oy - ny));
  }
  return best <= 1.2 * D + 2;
}

function toStage(f: LinkFrame, b: Blob) {
  const [X, Y] = apply(f.H, b.x, b.y);
  return { X, Y, D: b.d * zoomOf(f.H) };
}

/**
 * Follow the ball from a known spot in one direction until the stretch ends,
 * `stop` is reached, or it's lost for good. Returns one entry per frame visited.
 */
export function follow(
  frames: LinkFrame[],
  start: { frame: number; X: number; Y: number; D: number; VX?: number; VY?: number },
  dir: 1 | -1,
  stop: number,
  opt: LinkOptions,
  beamWidth = 16,
): Array<BallAt | null> {
  const seg = frames[start.frame].seg;
  const fps = estimateFps(frames);
  const maxMiss = Math.max(4, Math.min(14, Math.round(0.25 * fps)));
  const vmax = opt.vmax ?? 70;
  let beam: Hyp[] = [
    {
      cost: 0,
      X: start.X,
      Y: start.Y,
      VX: start.VX ?? 0,
      VY: start.VY ?? 0,
      D: start.D,
      miss: 0,
      lastX: start.X,
      lastY: start.Y,
      lastT: dir * frames[start.frame].t,
      node: { frame: start.frame, blob: -2, X: start.X, Y: start.Y, D: start.D, parent: null },
      kick: null,
    },
  ];
  let lastFrame = start.frame;
  const dead: Hyp[] = [];
  for (let j = start.frame + dir; dir > 0 ? j < stop : j > stop; j += dir) {
    const f = frames[j];
    if (!f || f.seg !== seg) break;
    const dt = Math.abs(f.t - frames[j - dir].t) || 1 / fps;
    // time as it runs in the direction we're going, so going backward works exactly like forward
    const ft = dir * f.t;
    const stage = f.blobs.map((b) => toStage(f, b));
    const clutter = Math.max(4, f.blobs.length) / opt.area;
    const next: Hyp[] = [];
    for (const h of beam) {
      const px = h.X + h.VX * dt;
      const py = h.Y + h.VY * dt;
      const speed = Math.hypot(h.VX, h.VY);
      const pxPerM = h.D / opt.ballMetres;
      const pending = h.kick !== null;
      // right after a kick the new speed is only roughly known: wider, and no second kick
      const sCv = pending
        ? 0.35 * h.D + 0.5 * speed * dt + 2
        : 0.35 * h.D + 0.1 * speed * dt + 1 + 0.5 * h.miss * h.D;
      const kickShare = pending ? 0 : KICK_SHARE;
      const sKick = Math.max(3 * h.D, vmax * pxPerM * dt);
      const gap = ft - h.lastT;
      const reach = Math.abs(gap) * vmax * pxPerM + 3 * h.D;
      for (let k = 0; k < stage.length; k++) {
        const q = stage[k];
        const r2 = (q.X - px) ** 2 + (q.Y - py) ** 2;
        const surprise = r2 > 9 * sCv * sCv;
        if (surprise && (pending || r2 > 9 * sKick * sKick)) continue;
        if (Math.hypot(q.X - h.lastX, q.Y - h.lastY) > reach) continue;
        const dens =
          ((1 - kickShare) * Math.exp(-r2 / (2 * sCv * sCv))) / (2 * Math.PI * sCv * sCv) +
          (kickShare * Math.exp(-r2 / (2 * sKick * sKick))) / (2 * Math.PI * sKick * sKick);
        const sizeErr = Math.log(q.D / h.D) / 0.3;
        const blob = f.blobs[k];
        const cost =
          -Math.log((P_DETECT * dens) / clutter + 1e-12) +
          0.5 * sizeErr * sizeErr -
          Math.log(0.25 + 0.75 * blob.fit);
        let kick = h.kick;
        if (surprise) {
          kick = { X: h.lastX, Y: h.lastY, vx: h.VX, vy: h.VY, t: h.lastT, dt, pts: [[ft, q.X, q.Y]] };
        } else if (kick) {
          kick = { ...kick, pts: [...kick.pts, [ft, q.X, q.Y]] };
          if (kick.pts.length >= KICK_CHECK) {
            if (!kickHolds(kick, h.D)) continue;
            kick = null;
          }
        }
        // a big surprise means a kick or a bounce: take the new velocity outright
        const vx = (q.X - h.lastX) / gap;
        const vy = (q.Y - h.lastY) / gap;
        const a = surprise || pending || h.miss > 0 ? 1 : 0.65;
        next.push({
          cost: h.cost + cost,
          X: q.X,
          Y: q.Y,
          VX: a * vx + (1 - a) * h.VX,
          VY: a * vy + (1 - a) * h.VY,
          D: 0.8 * h.D + 0.2 * q.D,
          miss: 0,
          lastX: q.X,
          lastY: q.Y,
          lastT: ft,
          node: { frame: j, blob: k, X: q.X, Y: q.Y, D: q.D, parent: h.node },
          kick,
        });
      }
      if (h.miss < maxMiss) {
        next.push({
          ...h,
          cost: h.cost - Math.log(1 - P_DETECT),
          X: px,
          Y: py,
          miss: h.miss + 1,
          node: { frame: j, blob: -1, X: px, Y: py, D: h.D, parent: h.node },
        });
      } else {
        dead.push(h);
      }
    }
    if (!next.length) break;
    // one guess per candidate (the cheapest), plus the best few "not seen" guesses
    next.sort((a, b) => a.cost - b.cost);
    const used = new Set<number>();
    let misses = 0;
    beam = [];
    for (const h of next) {
      const k = h.node.blob;
      if (k >= 0) {
        if (used.has(k)) continue;
        used.add(k);
      } else if (++misses > 3) continue;
      beam.push(h);
      if (beam.length >= beamWidth) break;
    }
    lastFrame = j;
    opt.trace?.(j, beam.map((h) => ({ cost: h.cost, X: h.X, Y: h.Y, VX: h.VX, VY: h.VY, miss: h.miss, pending: !!h.kick })));
  }
  // best guess overall: a living one, or one that ran out, charged as unseen for the frames it missed
  const missCost = -Math.log(1 - P_DETECT);
  let best: Hyp | null = null;
  let bestCost = Infinity;
  for (const h of [...beam, ...dead]) {
    const left = Math.abs(lastFrame - h.node.frame);
    const c = h.cost + left * missCost;
    if (c < bestCost) {
      bestCost = c;
      best = h;
    }
  }
  const n = Math.abs(lastFrame - start.frame) + 1;
  const out: Array<BallAt | null> = new Array(n).fill(null);
  if (!best) return out;
  // trim trailing unseen frames
  let node: Node | null = best.node;
  while (node && node.blob === -1) node = node.parent;
  for (; node; node = node.parent) {
    const f = frames[node.frame];
    const inv = invert(f.H);
    const [x, y] = apply(inv, node.X, node.Y);
    const z = zoomOf(f.H);
    out[Math.abs(node.frame - start.frame)] = {
      frame: node.frame,
      seen: node.blob !== -1,
      x,
      y,
      d: node.D / z,
      X: node.X,
      Y: node.Y,
      D: node.D,
      from: start.frame,
    };
  }
  return out;
}

export function estimateFps(frames: LinkFrame[]): number {
  const dts: number[] = [];
  for (let i = 1; i < Math.min(frames.length, 200); i++) {
    const dt = frames[i].t - frames[i - 1].t;
    if (dt > 0) dts.push(dt);
  }
  if (!dts.length) return 30;
  dts.sort((a, b) => a - b);
  return 1 / dts[dts.length >> 1];
}

/**
 * A good place to start when nobody has tapped the ball in this stretch: a
 * ball-like blob that moves smoothly and quickly for a few frames.
 */
export function findSeed(
  frames: LinkFrame[],
  from: number,
  to: number,
  opt: LinkOptions,
  expectD: (frame: number) => [number, number],
): Anchor | null {
  let best: { score: number; a: Anchor } | null = null;
  const look = 6;
  for (let i = from; i < to - look; i += 2) {
    const f = frames[i];
    const [dlo, dhi] = expectD(i);
    const cands = f.blobs.filter((b) => b.fit > 0.45 && b.d >= dlo && b.d <= dhi).slice(0, 8);
    for (const b of cands) {
      const s = toStage(f, b);
      const path = follow(frames, { frame: i, ...s }, 1, Math.min(to, i + look + 1), opt, 6);
      const seen = path.filter((p) => p && p.seen);
      if (seen.length < look - 1) continue;
      const first = seen[0]!;
      const last = seen[seen.length - 1]!;
      const dt = frames[last.frame].t - frames[first.frame].t;
      if (dt <= 0) continue;
      // metres per second, from the ball's own size
      const mps = (Math.hypot(last.X - first.X, last.Y - first.Y) / dt) * (opt.ballMetres / s.D);
      if (mps < 4) continue;
      // steady: compare the two halves' speeds
      const mid = seen[seen.length >> 1]!;
      const v1 = Math.hypot(mid.X - first.X, mid.Y - first.Y) / (frames[mid.frame].t - frames[first.frame].t || 1);
      const v2 = Math.hypot(last.X - mid.X, last.Y - mid.Y) / (frames[last.frame].t - frames[mid.frame].t || 1);
      const steady = Math.min(v1, v2) / Math.max(v1, v2, 1e-6);
      if (steady < 0.6) continue;
      const score = b.fit * steady * seen.length;
      if (!best || score > best.score) best = { score, a: { frame: i, x: b.x, y: b.y, d: b.d, user: false } };
    }
  }
  return best ? best.a : null;
}

export interface Tracklet {
  pts: Array<{ frame: number; X: number; Y: number; D: number; fit: number }>;
  fit: number;
}

/**
 * Every smooth, fast path of ball-sized blobs in a stretch: what a shot looks
 * like when you don't yet know where the ball is. Clutter (socks, shirts,
 * lines) rarely moves fast and smoothly for five frames running.
 */
export function findFlights(frames: LinkFrame[], lo: number, hi: number, opt: LinkOptions, expectD: (frame: number) => [number, number]): Tracklet[] {
  const vmax = opt.vmax ?? 70;
  const stage = frames.map((f, i) =>
    i >= lo && i < hi
      ? f.blobs.map((b) => {
          const s = toStage(f, b);
          return { ...s, fit: b.fit };
        })
      : [],
  );
  // blobs that sit in the same spot a frame earlier or later aren't flying
  const still = stage.map((st, i) =>
    st.map((A) => {
      for (const j of [i - 1, i + 1]) {
        if (j < lo || j >= hi || frames[j].seg !== frames[i].seg) continue;
        for (const B of stage[j]) {
          if (Math.hypot(B.X - A.X, B.Y - A.Y) < 0.35 * A.D + 1 && B.D / A.D > 0.7 && B.D / A.D < 1.4) return true;
        }
      }
      return false;
    }),
  );
  const out: Tracklet[] = [];
  const all: Tracklet[] = [];
  for (let j = lo; j < hi - 3; j++) {
    const [dlo, dhi] = expectD(j);
    for (let a = 0; a < stage[j].length; a++) {
      const A = stage[j][a];
      if (A.D < dlo || A.D > dhi || still[j][a]) continue;
      for (let g = 1; g <= 2; g++) {
        const jb = j + g;
        if (jb >= hi || frames[jb].seg !== frames[j].seg) break;
        const dt0 = frames[jb].t - frames[j].t;
        if (dt0 <= 0) continue;
        for (let b = 0; b < stage[jb].length; b++) {
          const B = stage[jb][b];
          if (still[jb][b]) continue;
          const ratio = B.D / A.D;
          if (ratio < 0.6 || ratio > 1.67) continue;
          let vx = (B.X - A.X) / dt0;
          let vy = (B.Y - A.Y) / dt0;
          const Dm = 0.5 * (A.D + B.D);
          const mps = (Math.hypot(vx, vy) * opt.ballMetres) / Dm;
          if (mps < 5 || mps > vmax) continue;
          // grow it frame by frame, allowing one missed frame at a time
          const pts = [
            { frame: j, X: A.X, Y: A.Y, D: A.D, fit: A.fit },
            { frame: jb, X: B.X, Y: B.Y, D: B.D, fit: B.fit },
          ];
          let cur = pts[1];
          let miss = 0;
          for (let k = jb + 1; k < hi && miss < 3; k++) {
            if (frames[k].seg !== frames[j].seg) break;
            const dt = frames[k].t - frames[cur.frame].t;
            const px = cur.X + vx * dt;
            const py = cur.Y + vy * dt;
            const dm = median(pts.map((p) => p.D));
            const speed = Math.hypot(vx, vy);
            // a flying ball keeps going: near where it was heading, at about the same speed
            const gate = 0.4 * dm + 0.15 * speed * dt + 1.5;
            let best = -1;
            let bestR = gate;
            for (let c = 0; c < stage[k].length; c++) {
              const C = stage[k][c];
              const r = Math.hypot(C.X - px, C.Y - py);
              if (r >= bestR || still[k][c]) continue;
              const q = C.D / dm;
              if (q < 0.6 || q > 1.67) continue;
              best = c;
              bestR = r;
            }
            if (best < 0) {
              miss++;
              continue;
            }
            const C = stage[k][best];
            const nvx = (C.X - cur.X) / dt;
            const nvy = (C.Y - cur.Y) / dt;
            vx = 0.7 * vx + 0.3 * nvx;
            vy = 0.7 * vy + 0.3 * nvy;
            cur = { frame: k, X: C.X, Y: C.Y, D: C.D, fit: C.fit };
            pts.push(cur);
            miss = 0;
          }
          if (pts.length < 4) continue;
          // fast all the way, not a jump onto something standing still
          const p0 = pts[0];
          const pn = pts[pts.length - 1];
          const span = frames[pn.frame].t - frames[p0.frame].t;
          const dist = Math.hypot(pn.X - p0.X, pn.Y - p0.Y);
          const dmAll = median(pts.map((p) => p.D));
          if ((dist / span) * (opt.ballMetres / dmAll) < 5) continue;
          const ux = (pn.X - p0.X) / dist;
          const uy = (pn.Y - p0.Y) / dist;
          const stepMean = dist / span;
          let steady = true;
          for (let q = 1; q < pts.length && steady; q++) {
            const dtq = frames[pts[q].frame].t - frames[pts[q - 1].frame].t;
            const along = (pts[q].X - pts[q - 1].X) * ux + (pts[q].Y - pts[q - 1].Y) * uy;
            if (along < 0.4 * stepMean * dtq) steady = false;
          }
          if (!steady) continue;
          const fit = pts.reduce((sum, p) => sum + p.fit, 0) / pts.length;
          all.push({ pts, fit });
        }
      }
    }
  }
  // longest and cleanest first; drop ones that reuse another's blobs
  all.sort((p, q) => q.pts.length + q.fit - (p.pts.length + p.fit));
  const key = new Map<string, number>();
  for (const t of all) {
    const shared = t.pts.filter((p) => key.has(`${p.frame}:${p.X.toFixed(1)}:${p.Y.toFixed(1)}`)).length;
    if (shared >= 2) continue;
    for (const p of t.pts) key.set(`${p.frame}:${p.X.toFixed(1)}:${p.Y.toFixed(1)}`, out.length);
    out.push(t);
  }
  return out;
}

function median(xs: number[]): number {
  const s = xs.slice().sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** Steady-speed line through the first few points of a tracklet (stage px, seconds). */
function lineOf(frames: LinkFrame[], pts: Tracklet['pts'], fromEnd: boolean) {
  const use = fromEnd ? pts.slice(-4) : pts.slice(0, 4);
  const ts = use.map((p) => frames[p.frame].t);
  const tm = ts.reduce((s, t) => s + t, 0) / ts.length;
  const xm = use.reduce((s, p) => s + p.X, 0) / use.length;
  const ym = use.reduce((s, p) => s + p.Y, 0) / use.length;
  let stt = 0;
  let stx = 0;
  let sty = 0;
  use.forEach((p, i) => {
    stt += (ts[i] - tm) ** 2;
    stx += (ts[i] - tm) * (p.X - xm);
    sty += (ts[i] - tm) * (p.Y - ym);
  });
  const vx = stt > 0 ? stx / stt : 0;
  const vy = stt > 0 ? sty / stt : 0;
  return { at: (t: number): [number, number] => [xm + vx * (t - tm), ym + vy * (t - tm)], vx, vy };
}

/**
 * Put flights the path missed back into it. A flight belongs to the ball when
 * it starts where the ball just was (or ends where it's next seen): a kick
 * changes the ball's speed, not its place. The path is then followed on from
 * the far end of the flight.
 */
function spliceFlights(
  frames: LinkFrame[],
  out: Array<BallAt | null>,
  lo: number,
  hi: number,
  anchors: number[],
  opt: LinkOptions,
  expectD: (frame: number) => [number, number],
) {
  const flights = findFlights(frames, lo, hi, opt, expectD);
  const fps = estimateFps(frames);
  const back = Math.max(3, Math.round(0.2 * fps));
  const done = new Set<Tracklet>();
  // frames a spliced flight covers: later ones can't take them back
  const locked = new Uint8Array(frames.length);
  for (let round = 0; round < 6; round++) {
    let pick: { t: Tracklet; dir: 1 | -1 } | null = null;
    for (const t of flights) {
      if (done.has(t)) continue;
      const first = t.pts[0];
      const last = t.pts[t.pts.length - 1];
      const on = t.pts.filter((p) => {
        const b = out[p.frame];
        return b && b.seen && Math.hypot(b.X - p.X, b.Y - p.Y) < 0.6 * p.D + 1;
      }).length;
      if (on >= 0.6 * t.pts.length) {
        done.add(t);
        continue;
      }
      if (t.pts.some((p) => locked[p.frame])) continue;
      const meets = (dir: 1 | -1): boolean => {
        // a recent sighting before the flight (or just after it) that the flight runs back into;
        // not only the very last one, since the path may have slipped onto a look-alike left behind
        const edge = dir > 0 ? first : last;
        const L = lineOf(frames, t.pts, dir < 0);
        const t1 = frames[edge.frame].t;
        const dm = median(t.pts.map((p) => p.D));
        for (let i = edge.frame - dir, n = 0; n < back && i >= lo && i < hi; i -= dir, n++) {
          const P = out[i];
          if (!P || !P.seen) continue;
          if (dm / P.D < 0.5 || dm / P.D > 2) continue;
          const t0 = frames[i].t;
          let best = Infinity;
          for (let q = 0; q <= 16; q++) {
            const tt = t0 + ((t1 - t0) * q) / 16;
            const [x, y] = L.at(tt);
            best = Math.min(best, Math.hypot(x - P.X, y - P.Y));
          }
          if (best > 1.5 * Math.max(P.D, edge.D) + 3) continue;
          // and the ball isn't still sitting there meanwhile
          let still = 0;
          for (const p of t.pts) {
            const b = out[p.frame];
            if (b && b.seen && Math.hypot(b.X - P.X, b.Y - P.Y) < 0.4 * P.D + 1 && b.D / P.D > 0.8 && b.D / P.D < 1.25) still++;
          }
          if (still < 0.5 * t.pts.length) return true;
        }
        return false;
      };
      // the path before (or after) the flight is only known when it was followed from a tap on that side
      const before = anchors.some((a) => a <= first.frame);
      const after = anchors.some((a) => a >= last.frame);
      if (anchors.some((a) => a > first.frame && a < last.frame)) continue;
      const dir: 1 | -1 | 0 = before && meets(1) ? 1 : after && meets(-1) ? -1 : 0;
      if (!dir) continue;
      const startF = dir > 0 ? first.frame : last.frame;
      if (!pick || (dir > 0 ? startF < (pick.dir > 0 ? pick.t.pts[0].frame : Infinity) : !pick)) pick = { t, dir };
    }
    if (!pick) break;
    const { t, dir } = pick;
    done.add(t);
    const first = t.pts[0];
    const last = t.pts[t.pts.length - 1];
    // the flight itself
    for (let i = first.frame; i <= last.frame; i++) {
      out[i] = null;
      locked[i] = 1;
    }
    for (const p of t.pts) {
      const f = frames[p.frame];
      const [x, y] = apply(invert(f.H), p.X, p.Y);
      out[p.frame] = { frame: p.frame, seen: true, x, y, d: p.D / zoomOf(f.H), X: p.X, Y: p.Y, D: p.D, from: dir > 0 ? first.frame : last.frame };
    }
    // and on from its far end, replacing whatever was there
    const end = dir > 0 ? last : first;
    const L = lineOf(frames, t.pts, dir > 0);
    const D = median(t.pts.map((p) => p.D));
    // up to the next tap that way, which has its own path
    const stopAt = dir > 0 ? Math.min(hi, ...anchors.filter((a) => a > end.frame)) : Math.max(lo - 1, ...anchors.filter((a) => a < end.frame));
    const onward = follow(frames, { frame: end.frame, X: end.X, Y: end.Y, D, VX: dir * L.vx, VY: dir * L.vy }, dir, stopAt, opt);
    for (let i = end.frame + dir; dir > 0 ? i < stopAt : i > stopAt; i += dir) if (!locked[i]) out[i] = null;
    for (const p of onward) if (p && p.frame !== end.frame && !locked[p.frame]) out[p.frame] = p;
  }
}

/** The whole clip: anchors (taps, the pick) first, then searches in stretches nobody covered. */
export function linkClip(
  frames: LinkFrame[],
  anchors: Anchor[],
  opt: LinkOptions,
  expectD: (frame: number) => [number, number],
): Array<BallAt | null> {
  const out: Array<BallAt | null> = new Array(frames.length).fill(null);
  const dist: number[] = new Array(frames.length).fill(Infinity);
  const segs = new Map<number, [number, number]>();
  frames.forEach((f, i) => {
    const s = segs.get(f.seg);
    if (!s) segs.set(f.seg, [i, i + 1]);
    else s[1] = i + 1;
  });
  const place = (path: Array<BallAt | null>, anchorFrame: number, user: boolean) => {
    for (const p of path) {
      if (!p) continue;
      if (!user) p.self = true;
      const dd = Math.abs(p.frame - anchorFrame) + (user ? 0 : 0.5);
      if (dd < dist[p.frame]) {
        dist[p.frame] = dd;
        out[p.frame] = p;
      }
    }
  };
  const run = (a: Anchor, lo: number, hi: number) => {
    const f = frames[a.frame];
    const [X, Y] = apply(f.H, a.x, a.y);
    const D = a.d * zoomOf(f.H);
    const start = { frame: a.frame, X, Y, D };
    const fwd = follow(frames, start, 1, hi, opt);
    const back = follow(frames, start, -1, lo - 1, opt);
    place(fwd, a.frame, a.user);
    place(back, a.frame, a.user);
    // the anchor frame itself is always seen
    dist[a.frame] = 0;
    out[a.frame] = { frame: a.frame, seen: true, x: a.x, y: a.y, d: a.d, X, Y, D, from: a.frame, self: !a.user || undefined };
  };
  for (const [, [lo, hi]] of segs) {
    const mine = anchors.filter((a) => a.frame >= lo && a.frame < hi).sort((a, b) => a.frame - b.frame);
    for (let k = 0; k < mine.length; k++) {
      const lo2 = k > 0 ? mine[k - 1].frame : lo;
      const hi2 = k < mine.length - 1 ? mine[k + 1].frame + 1 : hi;
      run(mine[k], lo2, hi2);
    }
    if (mine.length)
      spliceFlights(
        frames,
        out,
        lo,
        hi,
        mine.map((a) => a.frame),
        opt,
        expectD,
      );
    // stretches still empty: look for a moving ball there
    for (let guard = 0; guard < 6; guard++) {
      let gapLo = -1;
      let gapHi = -1;
      let runLo = -1;
      for (let i = lo; i <= hi; i++) {
        const empty = i < hi && !out[i];
        if (empty && runLo < 0) runLo = i;
        if (!empty && runLo >= 0) {
          if (i - runLo > gapHi - gapLo) {
            gapLo = runLo;
            gapHi = i;
          }
          runLo = -1;
        }
      }
      if (gapLo < 0 || gapHi - gapLo < 8) break;
      const seed = findSeed(frames, gapLo, gapHi, opt, expectD);
      if (!seed) break;
      run(seed, gapLo, gapHi);
      if (!out[seed.frame]) break;
    }
  }
  return out;
}
