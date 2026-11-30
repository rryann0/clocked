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
    out[a.frame] = { frame: a.frame, seen: true, x: a.x, y: a.y, d: a.d, X, Y, D, from: a.frame };
  };
  for (const [, [lo, hi]] of segs) {
    const mine = anchors.filter((a) => a.frame >= lo && a.frame < hi).sort((a, b) => a.frame - b.frame);
    for (let k = 0; k < mine.length; k++) {
      const lo2 = k > 0 ? mine[k - 1].frame : lo;
      const hi2 = k < mine.length - 1 ? mine[k + 1].frame + 1 : hi;
      run(mine[k], lo2, hi2);
    }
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
