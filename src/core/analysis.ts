// The two passes over a clip, with no browser in sight so tests can drive them:
//   1. read: follow the camera and find the cuts (small frames, runs on load)
//   2. scan: list ball-like blobs in every full-size frame (after the pick)
// then link the ball into a path and work out the speeds (instant, so a tap
// that fixes the ball re-runs only this part).

import { Blob, BallLook, findBlobs } from './ball';
import { CameraFollower, compose, IDENTITY, invert, Sim, upscale, zoomOf, apply } from './camera';
import { fingerprint, fingerprintDistance, grayAt, Rgba } from './image';
import { measureSpeeds, SpeedResult } from './speed';
import { Anchor, BallAt, linkClip, LinkFrame } from './track';

export interface CameraFrame {
  t: number;
  seg: number;
  /** previous frame → this one, full-size pixels */
  M: Sim;
  /** this frame → its stretch's stage coordinates */
  H: Sim;
  /** the camera could be followed into this frame */
  ok: boolean;
  /** too plain to follow: assumed still */
  blind: boolean;
  /** how far the background moved since the last frame, full-size pixels */
  pan: number;
  inliers: number;
  /** the same picture as the frame before (a 25 fps clip saved at 30 repeats every 6th) */
  repeat: boolean;
}

export interface Boundary {
  frame: number;
  t: number;
  /** first frame after it (a cut is one frame; a camera swing can last a while) */
  to: number;
  toT: number;
  kind: 'cut' | 'lost';
}

export interface CameraRead {
  frames: CameraFrame[];
  boundaries: Boundary[];
  /** the camera pans or zooms somewhere in the clip */
  moving: boolean;
  /** typical number of background spots it locks onto */
  spots: number;
}

/** Size of the small frames the camera is followed on. */
export function readSize(w: number, h: number): [number, number] {
  const aw = Math.min(640, w);
  return [aw, Math.max(32, Math.round((h * aw) / w))];
}

export class CameraReader {
  private follower = new CameraFollower();
  private prevFp: Float32Array | null = null;
  private prevGray: Float32Array | null = null;
  /** mean change in brightness from the frame before, per frame */
  private diffs: number[] = [];
  private seg = 0;
  readonly frames: CameraFrame[] = [];
  /** every frame where the picture couldn't be joined to the last one */
  private breaks: Array<{ frame: number; t: number; kind: Boundary['kind'] }> = [];
  private k: number;

  constructor(
    readonly fullW: number,
    readonly fullH: number,
  ) {
    this.k = fullW / readSize(fullW, fullH)[0];
  }

  /** `small` is the frame at readSize(). */
  push(small: Rgba, t: number) {
    const gray = grayAt(small, small.width, small.height);
    const fp = fingerprint(gray);
    let diff = Infinity;
    if (this.prevGray && this.prevGray.length === gray.data.length) {
      let sum = 0;
      for (let k = 0; k < gray.data.length; k += 3) sum += Math.abs(gray.data[k] - this.prevGray[k]);
      diff = sum / Math.ceil(gray.data.length / 3);
    }
    this.diffs.push(diff);
    this.prevGray = gray.data;
    const m = this.follower.step(gray);
    const i = this.frames.length;
    let M = upscale(m.sim, this.k);
    let ok = m.ok;
    let boundary: Boundary['kind'] | null = null;
    if (i > 0 && this.prevFp) {
      const dist = fingerprintDistance(this.prevFp, fp);
      if (!m.ok) boundary = dist > 0.08 ? 'cut' : 'lost';
      else if (dist > 0.8) boundary = 'cut';
    }
    this.prevFp = fp;
    let H: Sim;
    if (i === 0 || boundary) {
      if (boundary) {
        this.seg++;
        this.breaks.push({ frame: i, t, kind: boundary });
      }
      M = IDENTITY;
      ok = boundary === null;
      H = IDENTITY;
    } else {
      H = compose(this.frames[i - 1].H, invert(M));
    }
    this.frames.push({
      t,
      seg: this.seg,
      M,
      H,
      ok,
      blind: m.blind,
      pan: m.blind ? NaN : m.shift * this.k,
      inliers: m.inliers,
      repeat: false,
    });
  }

  /**
   * Breaks close together are one moment: a phone whipped round after a goal
   * fails to follow for a dozen frames in a row, which is one lost stretch,
   * not a dozen cuts. A lone break with a new picture is a cut.
   */
  private boundaries(): Boundary[] {
    const n = this.frames.length;
    const dts = this.frames.slice(1, 60).map((f, i) => f.t - this.frames[i].t).filter((d) => d > 0).sort((a, b) => a - b);
    const fps = dts.length ? 1 / dts[dts.length >> 1] : 30;
    const near = Math.max(3, Math.round(0.12 * fps));
    const out: Boundary[] = [];
    for (const b of this.breaks) {
      const last = out[out.length - 1];
      if (last && b.frame - (last.to - 1) <= near) {
        last.to = b.frame + 1;
        last.kind = 'lost';
        continue;
      }
      out.push({ frame: b.frame, t: b.t, to: b.frame + 1, toT: b.t, kind: b.kind });
    }
    for (const b of out) {
      b.to = Math.min(n, b.to);
      b.toT = this.frames[b.to - 1]?.t ?? b.t;
    }
    return out;
  }

  /**
   * Repeated frames: ones that barely differ from the frame before while the
   * frames around them change a lot. A still scene changes little everywhere,
   * so it doesn't count.
   */
  private markRepeats() {
    const d = this.diffs;
    const marks: number[] = [];
    for (let i = 1; i < d.length; i++) {
      const around = [];
      for (let j = Math.max(1, i - 3); j <= Math.min(d.length - 1, i + 3); j++) if (j !== i) around.push(d[j]);
      around.sort((a, b) => a - b);
      const med = around[around.length >> 1];
      if (med > 0.3 && d[i] < 0.15 * med) marks.push(i);
    }
    if (marks.length < 3) return;
    for (const i of marks) if (!this.breaks.some((b) => b.frame === i)) this.frames[i].repeat = true;
  }

  finish(): CameraRead {
    this.markRepeats();
    const pans = this.frames.map((f) => f.pan).filter((p) => !Number.isNaN(p));
    const movingFrames = pans.filter((p) => p > 1).length;
    const zooms = this.frames.filter((f) => Math.abs(zoomOf(f.M) - 1) > 0.004).length;
    const spots = this.frames.map((f) => f.inliers).filter((n) => n > 0).sort((a, b) => a - b);
    return {
      frames: this.frames,
      boundaries: this.boundaries(),
      moving: movingFrames + zooms >= Math.max(5, 0.03 * this.frames.length),
      spots: spots.length ? spots[spots.length >> 1] : 0,
    };
  }
}

export interface Pick {
  frame: number;
  x: number;
  y: number;
  d: number;
  look: BallLook;
}

/** Ball sizes worth listing in a frame, given where and how big it was picked. */
export function sizeRange(read: CameraRead, pick: Pick, frame: number): [number, number] {
  const f = read.frames[frame];
  const p = read.frames[pick.frame];
  if (f && p && f.seg === p.seg) {
    const expect = (pick.d * zoomOf(p.H)) / zoomOf(f.H);
    return [Math.max(1.6, 0.45 * expect), 2.6 * expect + 2];
  }
  return [Math.max(1.6, 0.25 * pick.d), 4 * pick.d + 2];
}

export function scanFrame(img: Rgba, read: CameraRead, pick: Pick, frame: number): Blob[] {
  const [dmin, dmax] = sizeRange(read, pick, frame);
  return findBlobs(img, { look: pick.look, dmin, dmax: Math.min(dmax, 0.4 * Math.min(img.width, img.height)) });
}

export interface MarkIn {
  frame: number;
  a: [number, number];
  b: [number, number];
  metres: number;
}

export interface Solved {
  ball: Array<BallAt | null>;
  speeds: SpeedResult;
}

export function solve(opts: {
  read: CameraRead;
  blobs: Blob[][];
  pick: Pick;
  taps: Anchor[];
  ballMetres: number;
  mark: MarkIn | null;
  width: number;
  height: number;
}): Solved {
  const { read, blobs, pick } = opts;
  const times = captureTimes(read);
  // a repeated frame shows nothing new: the ball isn't looked for there
  const frames: LinkFrame[] = read.frames.map((f, i) => ({ t: times[i], seg: f.seg, H: f.H, blobs: f.repeat ? [] : (blobs[i] ?? []) }));
  const anchors: Anchor[] = [{ frame: pick.frame, x: pick.x, y: pick.y, d: pick.d, user: true }, ...opts.taps];
  const ball = linkClip(
    frames,
    anchors,
    { ballMetres: opts.ballMetres, pickD: pick.d, area: opts.width * opts.height },
    (i) => sizeRange(read, pick, i),
  );
  const marks = [];
  if (opts.mark) {
    const f = read.frames[opts.mark.frame];
    if (f) {
      const a = apply(f.H, opts.mark.a[0], opts.mark.a[1]);
      const b = apply(f.H, opts.mark.b[0], opts.mark.b[1]);
      marks.push({ stagePx: Math.hypot(a[0] - b[0], a[1] - b[1]), metres: opts.mark.metres, seg: f.seg });
    }
  }
  const speeds = measureSpeeds({
    frames: read.frames.map((f, i) => ({ t: times[i], seg: f.seg, pan: f.ok ? f.pan : NaN })),
    ball,
    ballMetres: opts.ballMetres,
    width: opts.width,
    height: opts.height,
    marks,
  });
  return { ball, speeds };
}

/**
 * When each frame was really taken. A clip that repeats frames regularly (25
 * fps saved at 30 repeats every 6th) shows the rest a little late or early;
 * the new frames were taken evenly, so they're spread evenly over the clip.
 * A repeated frame sits halfway between its neighbours (nothing is measured there).
 */
export function captureTimes(read: CameraRead): number[] {
  const f = read.frames;
  const t = f.map((x) => x.t);
  const reps = f.filter((x) => x.repeat).length;
  if (reps < Math.max(3, 0.05 * f.length)) return t;
  const fresh = f.map((x, i) => (x.repeat ? -1 : i)).filter((i) => i >= 0);
  if (fresh.length < 2) return t;
  const t0 = t[fresh[0]];
  const step = (t[fresh[fresh.length - 1]] - t0) / (fresh.length - 1);
  const out = t.slice();
  fresh.forEach((i, k) => (out[i] = t0 + k * step));
  for (let i = 0; i < f.length; i++) {
    if (!f[i].repeat) continue;
    const prev = out[i - 1] ?? out[i];
    let j = i + 1;
    while (j < f.length && f[j].repeat) j++;
    const next = j < f.length ? out[j] : prev + step;
    out[i] = prev + (next - prev) / (j - i + 1);
  }
  return out;
}

/** How far apart the ball's size and a marked distance put the scale (0.02 = 2%). */
export function scaleAgreement(pickD: number, ballMetres: number, markPx: number, metres: number): number {
  const mBall = ballMetres / pickD;
  const mMark = metres / markPx;
  return Math.abs(mMark / mBall - 1);
}
