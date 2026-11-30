// List the fast, smooth paths ("flights") the tracker can see in a bench clip.
//   npx tsx scripts/flights.ts gradel-penalty 80-120   (AT=x,y also prints blobs near x,y)
import { CameraReader, readSize, scanFrame, sizeRange, Pick } from '../src/core/analysis';
import { snapBall } from '../src/core/ball';
import { findFlights } from '../src/core/track';
import { BENCH } from '../src/core/clips';
import { sportById } from '../src/core/sports';
import { fileSource } from './lib/decode';
const clip = BENCH.find((c) => c.id === process.argv[2])!;
const [a, b] = (process.argv[3] ?? '0-9999').split('-').map(Number);
const src = fileSource(`public/${clip.file}`);
const [rw, rh] = readSize(src.width, src.height);
const reader = new CameraReader(src.width, src.height);
await src.each(rw, rh, (img, t) => { reader.push(img, t); });
const read = reader.finish();
let snap: ReturnType<typeof snapBall> = null;
await src.each(src.width, src.height, (img, _t, i) => { if (i < clip.tap.frame) return; snap = snapBall(img, clip.tap.x, clip.tap.y); return false; });
const s = snap!;
const pick: Pick = { frame: clip.tap.frame, x: s.x, y: s.y, d: s.d, look: s.look };
const blobs: any[] = [];
await src.each(src.width, src.height, (img, _t, i) => { blobs[i] = scanFrame(img, read, pick, i); });
const frames = read.frames.map((f, i) => ({ t: f.t, seg: f.seg, H: f.H, blobs: blobs[i] ?? [] }));
const fl = findFlights(frames, Math.max(0, a), Math.min(frames.length, b), { ballMetres: sportById(clip.sport).cm / 100, pickD: s.d, area: src.width * src.height }, (i) => sizeRange(read, pick, i));
for (const t of fl) console.log(t.pts.length, t.fit.toFixed(2), t.pts.map((p) => `${p.frame}:${p.X.toFixed(0)},${p.Y.toFixed(0)},${p.D.toFixed(1)}`).join(' '));
if (process.env.AT) {
  const [x, y] = process.env.AT.split(',').map(Number);
  for (let i = a; i < b; i++) {
    const f = frames[i];
    const near = f.blobs.filter((q: any) => Math.hypot(q.x - x, q.y - y) < 60);
    const { apply } = await import('../src/core/camera');
    console.log(i, near.map((q: any) => { const [X, Y] = apply(f.H, q.x, q.y); return `${q.x.toFixed(0)},${q.y.toFixed(0)}→${X.toFixed(1)},${Y.toFixed(1)} d${q.d.toFixed(1)}`; }).join(' | '));
  }
}
