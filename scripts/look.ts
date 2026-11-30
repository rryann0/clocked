// Look at one clip closely: snap at a tap, list blobs per frame near a spot.
//   npx tsx scripts/look.ts public/real/gradel-penalty.mp4 snap 80 338 395
//   npx tsx scripts/look.ts public/real/gradel-penalty.mp4 blobs 80 338 395 86 110 [x0 y0 x1 y1]
import { snapBall, findBlobs } from '../src/core/ball';
import { fileSource } from './lib/decode';

const [file, cmd, fs, xs, ys, a, b, ...box] = process.argv.slice(2);
const src = fileSource(file);
const tf = Number(fs);
let snapLook: ReturnType<typeof snapBall> = null;
await src.each(src.width, src.height, (img, _t, i) => {
  if (i < tf) return;
  snapLook = snapBall(img, Number(xs), Number(ys));
  return false;
});
const s = snapLook as ReturnType<typeof snapBall>;
if (!s) {
  console.log('no snap');
  process.exit(0);
}
console.log(`snap ${s.x.toFixed(1)},${s.y.toFixed(1)} d ${s.d.toFixed(2)} major ${s.major.toFixed(1)} minor ${s.minor.toFixed(1)} fit ${s.fit.toFixed(2)} smeared ${s.smeared} colour ${s.look.color.map((c) => c.toFixed(3))}`);
if (cmd === 'blobs') {
  const [x0, y0, x1, y1] = box.length ? box.map(Number) : [0, 0, src.width, src.height];
  const dmin = Math.max(1.6, 0.45 * s.d);
  const dmax = 2.6 * s.d + 2;
  await src.each(src.width, src.height, (img, _t, i) => {
    if (i < Number(a)) return;
    if (i > Number(b)) return false;
    const bl = findBlobs(img, { look: s.look, dmin, dmax, limit: Number(process.env.LIMIT ?? 200) }).filter((q) => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1);
    console.log(i, bl.map((q) => `${q.x.toFixed(0)},${q.y.toFixed(0)} d${q.d.toFixed(1)} ${q.major.toFixed(0)}x${q.minor.toFixed(0)} f${q.fit.toFixed(2)}`).join(' | '));
  });
}
