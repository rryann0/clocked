import { describe, expect, it } from 'vitest';
import { apply, CameraFollower, compose, invert, zoomOf } from '../src/core/camera';
import { Gray } from '../src/core/image';

/** A textured picture seen through a camera that pans by (dx, dy) and zooms by z about the centre. */
function scene(w: number, h: number, dx: number, dy: number, z: number): Gray {
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // undo the camera: where in the world this pixel looks
      const X = (x - w / 2) / z + w / 2 + dx;
      const Y = (y - h / 2) / z + h / 2 + dy;
      data[y * w + x] =
        128 + 50 * Math.sin(X * 0.21) * Math.cos(Y * 0.17) + 30 * Math.sin(X * 0.05 + Y * 0.09) + 20 * Math.cos(X * 0.37 - Y * 0.11);
    }
  }
  return { w, h, data };
}

describe('camera follower', () => {
  it('finds a pan', () => {
    const f = new CameraFollower();
    f.step(scene(320, 180, 0, 0, 1));
    const m = f.step(scene(320, 180, 6.4, -2.3, 1));
    expect(m.ok).toBe(true);
    // the picture moves the other way to the camera
    const [x, y] = apply(m.sim, 160, 90);
    expect(x - 160).toBeCloseTo(-6.4, 1);
    expect(y - 90).toBeCloseTo(2.3, 1);
  });

  it('finds a zoom', () => {
    const f = new CameraFollower();
    f.step(scene(320, 180, 0, 0, 1));
    const m = f.step(scene(320, 180, 0, 0, 1.03));
    expect(m.ok).toBe(true);
    expect(zoomOf(m.sim)).toBeCloseTo(1.03, 2);
  });

  it('composes and inverts', () => {
    const a = { a: 1.1, b: 0.05, tx: 3, ty: -2 };
    const b = { a: 0.95, b: -0.02, tx: -7, ty: 4 };
    const [x, y] = apply(compose(a, b), 10, 20);
    const [x2, y2] = apply(a, ...apply(b, 10, 20));
    expect(x).toBeCloseTo(x2, 9);
    expect(y).toBeCloseTo(y2, 9);
    const [x3, y3] = apply(invert(a), ...apply(a, 5, 6));
    expect(x3).toBeCloseTo(5, 9);
    expect(y3).toBeCloseTo(6, 9);
  });
});
