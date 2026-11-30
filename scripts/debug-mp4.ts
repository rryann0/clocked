// The analysis on the encoded sample (decoded by ffmpeg), to see what compression changes.
import { execFileSync } from 'node:child_process';
import { CameraReader, readSize, scanFrame, solve, Pick } from '../src/core/analysis';
import { snapBall } from '../src/core/ball';
import { shrink } from '../src/core/image';
import { BALL_M, ballImage, DEFAULTS, frameCount, TRUTH } from '../test/synth';
const o = DEFAULTS;
const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', 'public/sample.mp4', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 2e9 });
const fsz = o.width * o.height * 4;
const n = frameCount(o);
const frames = Array.from({ length: n }, (_, i) => ({ width: o.width, height: o.height, data: new Uint8ClampedArray(raw.buffer, raw.byteOffset + i * fsz, fsz) }));
const [rw, rh] = readSize(o.width, o.height);
const reader = new CameraReader(o.width, o.height);
frames.forEach((f, i) => reader.push(shrink(f, rw, rh), i / o.fps));
const read = reader.finish();
const pf = Number(process.argv[2] ?? 10);
const tr = ballImage(pf / o.fps, o);
const snap = snapBall(frames[pf], tr.x, tr.y)!;
const pick: Pick = { frame: pf, x: snap.x, y: snap.y, d: snap.d, look: snap.look };
const blobs = frames.map((f, i) => scanFrame(f, read, pick, i));
const res = solve({ read, blobs, pick, taps: [], ballMetres: BALL_M, mark: null, width: o.width, height: o.height });
for (const f of res.speeds.flights) console.log(`flight ${f.start}-${f.end} seen ${f.seen}/${f.frames} top ${(f.top.v * 3.6).toFixed(1)} shot ${f.shot} ${f.verdict} ${f.why}`);
for (let i = 118; i < 140; i++) {
  const b = res.ball[i];
  const t = ballImage(i / o.fps, o);
  console.log(i, b ? `${b.seen ? 'seen' : 'guess'} ${b.x.toFixed(1)},${b.y.toFixed(1)} X${b.X.toFixed(1)}` : 'none', 'truth', t.x.toFixed(1), t.y.toFixed(1), 'blobs near', blobs[i].filter((q) => Math.hypot(q.x - t.x, q.y - t.y) < 6).length);
}
import { follow } from '../src/core/track';
import { apply, zoomOf } from '../src/core/camera';
if (process.argv.includes('--trace')) {
  const lf = read.frames.map((f, i) => ({ t: f.t, seg: f.seg, H: f.H, blobs: blobs[i] }));
  const [X, Y] = apply(read.frames[pf].H, pick.x, pick.y);
  follow(lf, { frame: pf, X, Y, D: pick.d * zoomOf(read.frames[pf].H) }, -1, 110, {
    ballMetres: BALL_M, pickD: pick.d, area: o.width * o.height,
    trace: (j, beam) => {
      if (j > 132 || j < 118) return;
      const t = ballImage(j / o.fps, o);
      const [tX, tY] = apply(read.frames[j].H, t.x, t.y);
      const st = lf[j].blobs.map((b) => apply(lf[j].H, b.x, b.y)).map(([x, y]) => `${x.toFixed(0)},${y.toFixed(0)}`).join(' ');
      console.log(j, 'truth', tX.toFixed(0), tY.toFixed(0), '| blobs', st);
      for (const h of beam.slice(0, 5)) console.log('   ', h.cost.toFixed(1), h.X.toFixed(0), h.Y.toFixed(0), 'V', h.VX.toFixed(0), h.VY.toFixed(0), 'miss', h.miss, h.pending ? 'PENDING' : '');
    },
  });
}
