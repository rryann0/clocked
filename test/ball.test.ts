import { describe, expect, it } from 'vitest';
import { findBlobs, snapBall } from '../src/core/ball';
import { ballImage, DEFAULTS, renderFrame } from './synth';

const o = DEFAULTS;
const frame = (i: number) => ({ width: o.width, height: o.height, data: renderFrame(i, o) });

describe('ball', () => {
  const still = ballImage(10 / o.fps, o);
  const snap = snapBall(frame(10), still.x + 3, still.y - 2)!;

  it('snaps to the ball near a tap and reads its size', () => {
    expect(snap).not.toBeNull();
    expect(Math.hypot(snap.x - still.x, snap.y - still.y)).toBeLessThan(0.6);
    expect(snap.d / still.d).toBeGreaterThan(0.97);
    expect(snap.d / still.d).toBeLessThan(1.03);
    expect(snap.smeared).toBe(false);
  });

  it('finds a smeared ball and still reads its true size', () => {
    // frame 30: the pass, moving about 10 px a frame, with motion blur
    const t = ballImage(30 / o.fps, o);
    const blobs = findBlobs(frame(30), { look: snap.look, dmin: 4, dmax: 25 });
    const hit = blobs.find((b) => Math.hypot(b.x - t.x, b.y - t.y) < 1);
    expect(hit).toBeTruthy();
    expect(hit!.d / t.d).toBeGreaterThan(0.96);
    expect(hit!.d / t.d).toBeLessThan(1.04);
    expect(hit!.major).toBeGreaterThan(hit!.minor);
  });

  it('ignores the pitch lines', () => {
    const blobs = findBlobs(frame(10), { look: snap.look, dmin: 4, dmax: 25 });
    // nothing long and thin
    for (const b of blobs) expect(b.minor / b.d).toBeGreaterThan(0.5);
  });
});
