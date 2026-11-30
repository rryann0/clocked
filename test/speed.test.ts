import { describe, expect, it } from 'vitest';
import { measureSpeeds, splitAtKicks } from '../src/core/speed';
import type { BallAt } from '../src/core/track';

const FPS = 50;
const PX_PER_M = 40;
const D = 0.22 * PX_PER_M;

/** a ball still for 20 frames, then kicked at v m/s, with a little position noise */
function track(v: number, noise = 0.2, grow = 0): { frames: Array<{ t: number; seg: number; pan: number }>; ball: BallAt[] } {
  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  const frames = [];
  const ball: BallAt[] = [];
  for (let i = 0; i < 60; i++) {
    const t = i / FPS;
    const moving = Math.max(0, t - 20 / FPS);
    const X = 300 + v * PX_PER_M * moving + noise * rand();
    const Y = 360 + noise * rand();
    const d = D * (1 + grow * moving);
    frames.push({ t, seg: 0, pan: 0 });
    ball.push({ frame: i, seen: true, x: X, y: Y, d, X, Y, D: d, from: 0 });
  }
  return { frames, ball };
}

describe('speeds', () => {
  it('splits at the kick', () => {
    const { ball } = track(25);
    const parts = splitAtKicks(ball.map((b, i) => ({ frame: i, t: i / FPS, X: b.X, Y: b.Y, D: b.D })));
    expect(parts.length).toBe(2);
    expect(Math.abs(parts[1][0].frame - 20)).toBeLessThanOrEqual(1);
  });

  it('reads a steady side-on shot', () => {
    const { frames, ball } = track(25);
    const r = measureSpeeds({ frames, ball, ballMetres: 0.22, width: 1280, height: 720, marks: [] });
    expect(r.shots.length).toBe(1);
    const s = r.shots[0];
    expect(s.top.v).toBeGreaterThan(25 * 0.97);
    expect(s.top.v).toBeLessThan(25 * 1.03);
    expect(s.verdict).toBe('good');
    expect(s.plusMinus).toBeGreaterThan(0);
    expect(s.plusMinus).toBeLessThan(0.1 * 25);
  });

  it('calls a ball that grows (coming at the camera) rough', () => {
    const { frames, ball } = track(5, 0.2, 1.5);
    const r = measureSpeeds({ frames, ball, ballMetres: 0.22, width: 1280, height: 720, marks: [] });
    expect(r.shots.length).toBe(1);
    expect(r.shots[0].verdict).toBe('rough');
    expect(r.shots[0].depth).toBe('toward');
    expect(r.shots[0].why).toMatch(/camera/);
  });

  it('uses a marked distance that agrees, and flags one that does not', () => {
    const { frames, ball } = track(25);
    const good = measureSpeeds({ frames, ball, ballMetres: 0.22, width: 1280, height: 720, marks: [{ stagePx: 16.5 * PX_PER_M, metres: 16.5, seg: 0 }] });
    expect(good.shots[0].markAgrees).toBe(true);
    expect(good.shots[0].why).toMatch(/both scales agree/);
    const bad = measureSpeeds({ frames, ball, ballMetres: 0.22, width: 1280, height: 720, marks: [{ stagePx: 11 * PX_PER_M, metres: 16.5, seg: 0 }] });
    expect(bad.shots[0].markAgrees).toBe(false);
    expect(bad.shots[0].verdict).toBe('rough');
  });
});
