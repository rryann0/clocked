// Running clocked on a clip from start to end with a fixed tap, and checking
// what it reads against an answer worked out by hand. The same code runs in
// node (scripts/bench.ts, test/real.test.ts) and on the bench page.

import { CameraRead, CameraReader, MarkIn, Pick, readSize, scanFrame, solve, Solved } from './analysis';
import { Blob, Snap, snapBall } from './ball';
import type { BenchClip, Answer } from './clips';
import { Rgba } from './image';
import type { Flight } from './speed';

export interface FrameSource {
  /** processing size (full frames, capped at 1920 wide) */
  width: number;
  height: number;
  /** every frame in order, drawn at w×h; stops early when fn returns false */
  each(w: number, h: number, fn: (img: Rgba, t: number, i: number) => void | boolean | Promise<void | boolean>): Promise<void>;
}

export interface RunResult {
  read: CameraRead;
  snap: Snap | null;
  pick: Pick | null;
  blobs: Blob[][];
  solved: Solved | null;
  ms: number;
}

/** The pick, moved onto the matching blob of the scan (same pixels, same frame numbering). */
export function anchoredPick(p: Pick, blobs: Blob[][]): Pick {
  let best = { frame: p.frame, x: p.x, y: p.y, d: p.d, dist: Infinity };
  for (const f of [p.frame, p.frame - 1, p.frame + 1]) {
    for (const b of blobs[f] ?? []) {
      const dist = Math.hypot(b.x - p.x, b.y - p.y) + (f === p.frame ? 0 : 1);
      if (dist < 1.5 * p.d + 2 && dist < best.dist) best = { frame: f, x: b.x, y: b.y, d: b.d, dist };
    }
  }
  return { frame: best.frame, x: best.x, y: best.y, d: best.d, look: p.look };
}

/**
 * The page's two passes and the solve, start to end: follow the camera, snap
 * to the ball at the tap, list blobs in every frame, link and measure.
 */
export async function runClip(
  src: FrameSource,
  setup: { tap: { frame: number; x: number; y: number }; ballMetres: number; mark: MarkIn | null },
  progress?: (frac: number) => void,
): Promise<RunResult> {
  const t0 = performanceNow();
  const W = src.width;
  const H = src.height;
  const [rw, rh] = readSize(W, H);
  const reader = new CameraReader(W, H);
  await src.each(rw, rh, (img, t) => {
    reader.push(img, t);
  });
  const read = reader.finish();
  const n = read.frames.length;
  let snap: Snap | null = null;
  await src.each(W, H, (img, _t, i) => {
    if (i < setup.tap.frame) return;
    snap = snapBall(img, setup.tap.x, setup.tap.y);
    return false;
  });
  progress?.(0.3);
  const blobs: Blob[][] = [];
  if (!snap) return { read, snap, pick: null, blobs, solved: null, ms: performanceNow() - t0 };
  const s = snap as Snap;
  const pick: Pick = { frame: setup.tap.frame, x: s.x, y: s.y, d: s.d, look: s.look };
  await src.each(W, H, (img, _t, i) => {
    if (i < n) blobs[i] = scanFrame(img, read, pick, i);
    progress?.(0.3 + (0.7 * (i + 1)) / n);
  });
  const solved = solve({ read, blobs, pick: anchoredPick(pick, blobs), taps: [], ballMetres: setup.ballMetres, mark: setup.mark, width: W, height: H });
  return { read, snap, pick, blobs, solved, ms: performanceNow() - t0 };
}

function performanceNow() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export interface AnswerCheck {
  answer: Answer;
  shot: Flight | null;
  ok: boolean;
  /** plain words: what happened */
  note: string;
}

export interface Grade {
  pass: boolean;
  checks: AnswerCheck[];
  /** shots called a good read that aren't the ball */
  wrongGood: Flight[];
  /** one line for the bench */
  note: string;
}

const kmh = (v: number) => v * 3.6;

/**
 * Pass when every hand-worked answer is inside the range clocked gives (its
 * own ± plus the answer's) and within 30% of it, and no "good read" lands
 * where the ball isn't moving. A rough read counts if its range holds the
 * answer; a huge ± alone doesn't make a pass.
 */
export function grade(clip: BenchClip, solved: Solved | null): Grade {
  const shots = solved?.speeds.shots ?? [];
  const checks: AnswerCheck[] = clip.answers.map((answer) => {
    let shot: Flight | null = null;
    let bestOverlap = 0;
    for (const s of shots) {
      const overlap = Math.min(s.end, answer.to) - Math.max(s.start, answer.from) + 1;
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        shot = s;
      }
    }
    if (!shot) return { answer, shot, ok: false, note: 'missed the shot' };
    const v = kmh(shot.top.v);
    const gap = Math.abs(v - answer.kmh);
    const room = kmh(shot.plusMinus) + answer.pm;
    // inside the ranges, and close enough to mean something: a ± of 70 km/h covers anything
    const near = gap <= 0.3 * answer.kmh;
    const ok = gap <= room && near;
    const side = v > answer.kmh ? 'high' : 'low';
    const note = ok
      ? shot.verdict === 'good'
        ? 'inside the range, good read'
        : 'inside its range, called rough'
      : gap <= room
        ? `${Math.round(gap)} km/h ${side}: inside its ± but too far off to count`
        : `${Math.round(gap)} km/h ${side}, outside the range${shot.verdict === 'good' ? ' and still called good' : ''}`;
    return { answer, shot, ok, note };
  });
  const inside = (s: Flight) => clip.moving.some(([a, b]) => Math.min(s.end, b) - Math.max(s.start, a) >= 0);
  const wrongGood = shots.filter((s) => s.verdict === 'good' && !inside(s));
  const pass = checks.every((c) => c.ok) && wrongGood.length === 0;
  let note: string;
  if (wrongGood.length) note = `called a good read on something that isn't the ball`;
  else if (pass) note = checks.length > 1 ? `inside the range on all ${checks.length} shots` : checks[0].note;
  else note = checks.find((c) => !c.ok)!.note;
  return { pass, checks, wrongGood, note };
}
