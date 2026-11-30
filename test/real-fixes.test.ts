// The fixes real footage asked for, on small made-up cases with known answers.
import { describe, expect, it } from 'vitest';
import { CameraRead, CameraReader, captureTimes } from '../src/core/analysis';
import { findBlobs, snapBall } from '../src/core/ball';
import { grade } from '../src/core/bench';
import { DRAWN } from '../src/core/clips';
import { IDENTITY } from '../src/core/camera';
import { measureSpeeds } from '../src/core/speed';
import type { BallAt } from '../src/core/track';

/** A grass frame with a ball that's half dark panels, some of them at its edge. */
function patterned(w = 160, h = 120, cx = 80.3, cy = 60.6, d = 16) {
  const data = new Uint8ClampedArray(w * h * 4);
  const r = d / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      // 4×4 supersampled cover of the disc, and of its dark panels
      let ball = 0;
      let dark = 0;
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < 4; i++) {
          const dx = x + (i + 0.5) / 4 - cx;
          const dy = y + (j + 0.5) / 4 - cy;
          if (dx * dx + dy * dy > r * r) continue;
          ball++;
          // a wedge of dark panel reaching the left edge, and a patch in the middle
          if ((dx < -0.2 * r && Math.abs(dy) < 0.45 * r) || Math.hypot(dx - 0.25 * r, dy + 0.3 * r) < 0.2 * r) dark++;
        }
      }
      const fb = ball / 16;
      const fd = dark / 16;
      const grass = [60, 150, 40];
      const white = [235, 235, 225];
      const panel = [40, 40, 60];
      for (let c = 0; c < 3; c++) data[p + c] = Math.round(grass[c] * (1 - fb) + white[c] * (fb - fd) + panel[c] * fd);
      data[p + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

describe('real-footage fixes', () => {
  it('reads a patterned ball at its full size, dark panels and all', () => {
    const img = patterned();
    const snap = snapBall(img, 84, 58)!;
    // a fifth of it is dark panel; counting only the white parts would read about 0.89
    expect(snap.d / 16).toBeGreaterThan(0.92);
    expect(snap.d / 16).toBeLessThan(1.06);
    const blobs = findBlobs(img, { look: snap.look, dmin: 6, dmax: 40 });
    const b = blobs.find((q) => Math.hypot(q.x - 80.3, q.y - 60.6) < 3)!;
    expect(b.d / 16).toBeGreaterThan(0.92);
    expect(b.d / 16).toBeLessThan(1.06);
  });

  it('counts a camera swing as one lost moment, not a dozen cuts', () => {
    const reader = new CameraReader(320, 180);
    const tex = (shift: number, seed: number) => {
      const data = new Uint8ClampedArray(320 * 180 * 4);
      for (let y = 0; y < 180; y++) {
        for (let x = 0; x < 320; x++) {
          const X = x + shift;
          const v = 128 + 60 * Math.sin(X * 0.21 + seed) * Math.cos(y * 0.17) + 30 * Math.sin(X * 0.05 + y * 0.09 + seed * 3);
          const p = (y * 320 + x) * 4;
          data[p] = data[p + 1] = data[p + 2] = v;
          data[p + 3] = 255;
        }
      }
      return { width: 320, height: 180, data };
    };
    let t = 0;
    // steady for 20 frames, a whip pan of 12 frames (each a new picture), steady again
    for (let i = 0; i < 20; i++) reader.push(tex(i * 2, 0), (t += 1 / 30));
    for (let i = 0; i < 12; i++) reader.push(tex(0, 1 + i * 1.7), (t += 1 / 30));
    for (let i = 0; i < 20; i++) reader.push(tex(i * 2, 50), (t += 1 / 30));
    const read = reader.finish();
    expect(read.boundaries.length).toBe(1);
    expect(read.boundaries[0].kind).toBe('lost');
    expect(read.boundaries[0].to - read.boundaries[0].frame).toBeGreaterThanOrEqual(10);
  });

  it('times a clip that repeats every 6th frame by its real frames', () => {
    // 25 fps saved at 30: frames 5, 11, 17… repeat the one before
    const frames = Array.from({ length: 60 }, (_, i) => ({ t: i / 30, seg: 0, M: IDENTITY, H: IDENTITY, ok: true, blind: false, pan: 0, inliers: 20, repeat: i % 6 === 5 }));
    const read: CameraRead = { frames, boundaries: [], moving: false, spots: 20 };
    const t = captureTimes(read);
    const fresh = t.filter((_, i) => !frames[i].repeat);
    const steps = fresh.slice(1).map((x, i) => x - fresh[i]);
    for (const s of steps) expect(s).toBeCloseTo(steps[0], 6);
    expect(1 / steps[0]).toBeGreaterThan(24.5);
    expect(1 / steps[0]).toBeLessThan(25.5);
  });

  it("doesn't call a jump onto something else a shot", () => {
    // still for 20 frames, one 90 px jump, then still again somewhere else
    const ball: Array<BallAt | null> = Array.from({ length: 40 }, (_, i) => {
      const X = i < 20 ? 300 : 390;
      return { frame: i, seen: true, x: X, y: 200, d: 10, X, Y: 200, D: 10, from: 0 };
    });
    const frames = Array.from({ length: 40 }, (_, i) => ({ t: i / 50, seg: 0, pan: 0 }));
    const res = measureSpeeds({ frames, ball, ballMetres: 0.22, width: 1280, height: 720, marks: [] });
    expect(res.shots.length).toBe(0);
  });

  it('passes the bench only inside the range and near the answer', () => {
    const shot = (kmh: number, pm: number, verdict: 'good' | 'rough', start = 100, end = 125) =>
      ({ start, end, top: { v: kmh / 3.6 }, plusMinus: pm / 3.6, verdict }) as never;
    const solved = (shots: never[]) => ({ ball: [], speeds: { flights: shots, shots, now: [] } }) as never;
    const one = { ...DRAWN, answers: [DRAWN.answers[1]], moving: [[100, 140]] as Array<[number, number]> };
    expect(grade(one, solved([shot(115, 7, 'good')])).pass).toBe(true);
    // a huge ± holds anything, but that's not a pass
    expect(grade(one, solved([shot(60, 80, 'rough')])).pass).toBe(false);
    // a good read where the ball isn't moving is a wrong one
    expect(grade(one, solved([shot(115, 7, 'good'), shot(50, 3, 'good', 10, 20)])).pass).toBe(false);
  });
});
