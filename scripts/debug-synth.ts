// Run the whole analysis on the drawn test clip and print what it finds.
import { CameraReader, readSize, scanFrame, solve, Pick } from '../src/core/analysis';
import { snapBall } from '../src/core/ball';
import { shrink } from '../src/core/image';
import { DEFAULTS, renderFrame, frameCount, ballImage, TRUTH, BALL_M, shot2Arrival, toImage } from '../test/synth';

const o = { ...DEFAULTS };
const n = frameCount(o);
const [rw, rh] = readSize(o.width, o.height);
const reader = new CameraReader(o.width, o.height);
const frames: Uint8ClampedArray[] = [];
let t0 = performance.now();
for (let i = 0; i < n; i++) {
  const data = renderFrame(i, o);
  frames.push(data);
}
console.log('render', ((performance.now() - t0) / 1000).toFixed(1), 's');
t0 = performance.now();
for (let i = 0; i < n; i++) reader.push(shrink({ width: o.width, height: o.height, data: frames[i] }, rw, rh), i / o.fps);
const read = reader.finish();
console.log('read', ((performance.now() - t0) / 1000).toFixed(1), 's', 'boundaries', read.boundaries, 'moving', read.moving, 'spots', read.spots);
// camera check: stage x of a world point over time
for (const i of [99, 100, 110, 120, 130, 140, 170]) {
  const f = read.frames[i];
  console.log('frame', i, 'pan', f.pan.toFixed(2), 'H', f.H.tx.toFixed(2), f.H.ty.toFixed(2), 'zoom', Math.hypot(f.H.a, f.H.b).toFixed(4), 'inl', f.inliers);
}
const pickFrame = 10;
const truth = ballImage(pickFrame / o.fps, o);
const snap = snapBall({ width: o.width, height: o.height, data: frames[pickFrame] }, truth.x + 2, truth.y - 1)!;
console.log('snap', snap.x.toFixed(2), snap.y.toFixed(2), 'd', snap.d.toFixed(2), 'truth', truth.x.toFixed(2), truth.y.toFixed(2), truth.d.toFixed(2), 'fit', snap.fit.toFixed(2));
const pick: Pick = { frame: pickFrame, x: snap.x, y: snap.y, d: snap.d, look: snap.look };
t0 = performance.now();
const blobs = frames.map((data, i) => scanFrame({ width: o.width, height: o.height, data }, read, pick, i));
console.log('scan', ((performance.now() - t0) / 1000).toFixed(1), 's', 'mean blobs', (blobs.reduce((s, b) => s + b.length, 0) / n).toFixed(1));
// how many frames have a blob within 2px of the truth
let near = 0;
for (let i = 0; i < n; i++) {
  const tr = ballImage(i / o.fps, o);
  if (blobs[i].some((b) => Math.hypot(b.x - tr.x, b.y - tr.y) < 2)) near++;
}
console.log('frames with the true ball among blobs', near, '/', n);
const mf = Math.round(TRUTH.mark.t * o.fps);
const a = toImage(TRUTH.mark.t, TRUTH.mark.x1, TRUTH.mark.y, o);
const b = toImage(TRUTH.mark.t, TRUTH.mark.x2, TRUTH.mark.y, o);
const useMark = process.argv.includes('--mark');
const res = solve({ read, blobs, pick, taps: [], ballMetres: BALL_M, mark: useMark ? { frame: mf, a, b, metres: 16.5 } : null, width: o.width, height: o.height });
let seen = 0, wrong = 0;
for (let i = 0; i < n; i++) {
  const p = res.ball[i];
  if (p && p.seen) {
    seen++;
    const tr = ballImage(i / o.fps, o);
    if (Math.hypot(p.x - tr.x, p.y - tr.y) > 3) wrong++;
  }
}
console.log('ball seen', seen, 'wrong', wrong);
for (const f of res.speeds.flights) {
  console.log(`flight seg${f.seg} frames ${f.start}-${f.end} seen ${f.seen}/${f.frames} top ${(f.top.v * 3.6).toFixed(1)} km/h ±${(f.plusMinus * 3.6).toFixed(1)} first ${(f.first.v * 3.6).toFixed(1)} last ${(f.last.v * 3.6).toFixed(1)} shot ${f.shot} ${f.verdict}: ${f.why} depth ${f.depth} ${f.depthShare.toFixed(2)}`);
}
console.log('truth: shot1 43.2, shot2 113.0 → arrival', (shot2Arrival().v * 3.6).toFixed(1), 'shot3', (Math.hypot(5, 25) * 3.6).toFixed(1));
if (process.argv.includes('--frames')) {
  for (let i = 0; i < n; i++) {
    const p = res.ball[i];
    const tr = ballImage(i / o.fps, o);
    const ok = p && Math.hypot(p.x - tr.x, p.y - tr.y) < 3;
    if (!ok || i % 10 === 0) console.log(i, p ? `${p.seen ? 'seen' : 'guess'} ${p.x.toFixed(1)},${p.y.toFixed(1)} d${p.d.toFixed(1)} from${p.from}` : 'none', 'truth', tr.x.toFixed(1), tr.y.toFixed(1), 'nblobs', blobs[i].length);
  }
}
import { writeFileSync } from 'node:fs';
writeFileSync('/tmp/clocked-track.json', JSON.stringify({ frames: read.frames.map((f) => ({ t: f.t, seg: f.seg, pan: f.ok ? f.pan : null })), ball: res.ball, width: o.width, height: o.height }));
