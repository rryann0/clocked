// Small image helpers that work on plain arrays, so the same code runs in the
// browser and in node tests.

export interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

export interface Gray {
  w: number;
  h: number;
  data: Float32Array;
}

/**
 * Pixel byte → brightness for measuring how much of a pixel the ball covers.
 * A camera blurs in linear light (power 2.4), but compression and scaling blur
 * the stored values (power 1). Power 1.9 sits between: on the drawn test clip
 * it reads ball sizes within about 1% both before and after H.264.
 */
export const LINEAR: Float32Array = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) t[i] = Math.pow(i / 255, 1.9);
  return t;
})();

/** Luma at a smaller size (box-averaged), for camera and cut work. */
export function grayAt(src: Rgba, w: number, h: number): Gray {
  const out = new Float32Array(w * h);
  const sx = src.width / w;
  const sy = src.height / h;
  const d = src.data;
  if (sx === 1 && sy === 1) {
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      out[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
    }
    return { w, h, data: out };
  }
  const step = Math.max(1, Math.floor(Math.min(sx, sy) / 2));
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.min(src.height, Math.max(y0 + 1, Math.floor((y + 1) * sy)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.min(src.width, Math.max(x0 + 1, Math.floor((x + 1) * sx)));
      let s = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy += step) {
        let p = (yy * src.width + x0) * 4;
        for (let xx = x0; xx < x1; xx += step, p += 4 * step) {
          s += 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
          n++;
        }
      }
      out[y * w + x] = s / n;
    }
  }
  return { w, h, data: out };
}

/** Halve with a 2×2 box after a light blur. */
export function half(g: Gray): Gray {
  const w = g.w >> 1;
  const h = g.h >> 1;
  const out = new Float32Array(w * h);
  const s = g.data;
  for (let y = 0; y < h; y++) {
    const r0 = 2 * y * g.w;
    const r1 = r0 + g.w;
    for (let x = 0; x < w; x++) {
      const c = 2 * x;
      out[y * w + x] = 0.25 * (s[r0 + c] + s[r0 + c + 1] + s[r1 + c] + s[r1 + c + 1]);
    }
  }
  return { w, h, data: out };
}

export function pyramid(g: Gray, levels: number): Gray[] {
  const out = [g];
  for (let i = 1; i < levels; i++) {
    const prev = out[i - 1];
    if (prev.w < 24 || prev.h < 24) break;
    out.push(half(prev));
  }
  return out;
}

/** Bilinear read with clamping at the edges. */
export function sample(g: Gray, x: number, y: number): number {
  if (x < 0) x = 0;
  else if (x > g.w - 1.001) x = g.w - 1.001;
  if (y < 0) y = 0;
  else if (y > g.h - 1.001) y = g.h - 1.001;
  const x0 = x | 0;
  const y0 = y | 0;
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * g.w + x0;
  const d = g.data;
  const a = d[i] + (d[i + 1] - d[i]) * fx;
  const b = d[i + g.w] + (d[i + g.w + 1] - d[i + g.w]) * fx;
  return a + (b - a) * fy;
}

/** 16-bin luma histogram plus a 4×4 grid of means: a cheap fingerprint for spotting cuts. */
export function fingerprint(g: Gray): Float32Array {
  const f = new Float32Array(16 + 16);
  const n = g.data.length;
  for (let i = 0; i < n; i++) {
    const v = g.data[i];
    f[Math.min(15, (v / 16) | 0)] += 1 / n;
  }
  const cw = g.w / 4;
  const ch = g.h / 4;
  for (let y = 0; y < g.h; y++) {
    const gy = Math.min(3, (y / ch) | 0);
    for (let x = 0; x < g.w; x++) {
      const gx = Math.min(3, (x / cw) | 0);
      f[16 + gy * 4 + gx] += g.data[y * g.w + x];
    }
  }
  const cell = cw * ch;
  for (let i = 16; i < 32; i++) f[i] /= cell * 255;
  return f;
}

/** 0 for the same picture, around 1 or more for a different one. */
export function fingerprintDistance(a: Float32Array, b: Float32Array): number {
  let hist = 0;
  for (let i = 0; i < 16; i++) hist += Math.abs(a[i] - b[i]);
  let grid = 0;
  for (let i = 16; i < 32; i++) grid += Math.abs(a[i] - b[i]);
  return 0.5 * hist + 2 * (grid / 16);
}

/** Box-shrink an RGBA frame (what a canvas does when drawing smaller). */
export function shrink(src: Rgba, w: number, h: number): Rgba {
  if (w === src.width && h === src.height) return src;
  const out = new Uint8ClampedArray(w * h * 4);
  const sx = src.width / w;
  const sy = src.height / h;
  const d = src.data;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const p = (yy * src.width + xx) * 4;
          r += d[p];
          g += d[p + 1];
          b += d[p + 2];
          n++;
        }
      }
      const q = (y * w + x) * 4;
      out[q] = r / n;
      out[q + 1] = g / n;
      out[q + 2] = b / n;
      out[q + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}
