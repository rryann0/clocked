// The whole thing on the drawn clip, whose true speeds are known.
import { describe, expect, it } from 'vitest';
import { CameraReader, readSize, scanFrame, solve, Pick } from '../src/core/analysis';
import { snapBall } from '../src/core/ball';
import { shrink } from '../src/core/image';
import { BALL_M, ballImage, DEFAULTS, frameCount, renderFrame, shot2Arrival, toImage, TRUTH } from './synth';

const o = DEFAULTS;
const n = frameCount(o);
const frames = Array.from({ length: n }, (_, i) => ({ width: o.width, height: o.height, data: renderFrame(i, o) }));
const [rw, rh] = readSize(o.width, o.height);
const reader = new CameraReader(o.width, o.height);
frames.forEach((f, i) => reader.push(shrink(f, rw, rh), i / o.fps));
const read = reader.finish();
const truth = ballImage(10 / o.fps, o);
const snap = snapBall(frames[10], truth.x + 2, truth.y + 1)!;
const pick: Pick = { frame: 10, x: snap.x, y: snap.y, d: snap.d, look: snap.look };
const blobs = frames.map((f, i) => scanFrame(f, read, pick, i));
const kmh = (v: number) => v * 3.6;

describe('drawn clip', () => {
  it('finds the cut and the pan', () => {
    expect(read.boundaries.map((b) => b.frame)).toEqual([Math.round(TRUTH.cut * o.fps)]);
    expect(read.moving).toBe(true);
  });

  it('follows the ball through the clip', () => {
    const { ball } = solve({ read, blobs, pick, taps: [], ballMetres: BALL_M, mark: null, width: o.width, height: o.height });
    let seen = 0;
    let wrong = 0;
    ball.forEach((b, i) => {
      if (!b || !b.seen) return;
      seen++;
      const t = ballImage(i / o.fps, o);
      if (Math.hypot(b.x - t.x, b.y - t.y) > 3) wrong++;
    });
    expect(seen).toBeGreaterThan(0.75 * n);
    expect(wrong).toBeLessThanOrEqual(3);
  });

  it('reads the three shots', () => {
    const { speeds } = solve({ read, blobs, pick, taps: [], ballMetres: BALL_M, mark: null, width: o.width, height: o.height });
    const [s1, s2, s3] = speeds.shots;
    expect(speeds.shots.length).toBe(3);
    // the pass: 43.2 km/h
    expect(kmh(s1.top.v)).toBeGreaterThan(43.2 * 0.96);
    expect(kmh(s1.top.v)).toBeLessThan(43.2 * 1.04);
    expect(s1.verdict).toBe('good');
    // the hard shot, with the camera panning after it: 113 km/h, slowing to the goal
    expect(kmh(s2.top.v)).toBeGreaterThan(113 * 0.96);
    expect(kmh(s2.top.v)).toBeLessThan(113 * 1.04);
    expect(Math.abs(kmh(s2.top.v) - 113)).toBeLessThan(kmh(s2.plusMinus));
    expect(kmh(s2.last.v)).toBeLessThan(kmh(s2.top.v));
    expect(Math.abs(kmh(s2.last.v) - kmh(shot2Arrival().v))).toBeLessThan(8);
    expect(s2.verdict).toBe('good');
    // after the cut, coming at the camera: rough, with a range that covers the truth
    const v3 = kmh(Math.hypot(5, 25));
    expect(s3.verdict).toBe('rough');
    expect(s3.depth).toBe('toward');
    expect(Math.abs(kmh(s3.top.v) - v3)).toBeLessThan(kmh(s3.plusMinus));
  });

  it('gives the same shots when the ball is picked late (followed backward in time)', () => {
    // picked while it sits in the net after shot 2, so shots 1 and 2 are found going backward
    const late = Math.round(TRUTH.mark.t * o.fps);
    const t = ballImage(late / o.fps, o);
    const s = snapBall(frames[late], t.x, t.y)!;
    const p: Pick = { frame: late, x: s.x, y: s.y, d: s.d, look: s.look };
    const lateBlobs = frames.map((f, i) => scanFrame(f, read, p, i));
    const { speeds } = solve({ read, blobs: lateBlobs, pick: p, taps: [], ballMetres: BALL_M, mark: null, width: o.width, height: o.height });
    expect(speeds.shots.length).toBe(3);
    expect(kmh(speeds.shots[0].top.v)).toBeGreaterThan(43.2 * 0.96);
    expect(kmh(speeds.shots[1].top.v)).toBeGreaterThan(113 * 0.96);
    expect(kmh(speeds.shots[1].top.v)).toBeLessThan(113 * 1.04);
    expect(speeds.shots[1].end).toBeGreaterThanOrEqual(Math.floor(shot2Arrival().t * o.fps) - 1);
  });

  it('agrees with a marked distance', () => {
    const mf = Math.round(TRUTH.mark.t * o.fps);
    const a = toImage(TRUTH.mark.t, TRUTH.mark.x1, TRUTH.mark.y, o);
    const b = toImage(TRUTH.mark.t, TRUTH.mark.x2, TRUTH.mark.y, o);
    const { speeds } = solve({ read, blobs, pick, taps: [], ballMetres: BALL_M, mark: { frame: mf, a, b, metres: 16.5 }, width: o.width, height: o.height });
    const s2 = speeds.shots[1];
    expect(s2.markAgrees).toBe(true);
    expect(kmh(s2.top.v)).toBeGreaterThan(113 * 0.97);
    expect(kmh(s2.top.v)).toBeLessThan(113 * 1.03);
  });
});
