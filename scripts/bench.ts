// The bench in node: run clocked on every clip with its fixed tap and check
// it against the hand-worked answers (the same check as the bench page).
//   npx tsx scripts/bench.ts [clip-id] [--path] [--blobs a-b]
import { grade, runClip } from '../src/core/bench';
import { BENCH } from '../src/core/clips';
import { sportById } from '../src/core/sports';
import { fileSource } from './lib/decode';

const args = process.argv.slice(2);
const only = args.find((a) => !a.startsWith('--') && !/^\d/.test(a));
const showPath = args.includes('--path');
const kmh = (v: number) => (v * 3.6).toFixed(1);
let passed = 0;
const clips = BENCH.filter((c) => !only || c.id === only);
for (const clip of clips) {
  const src = fileSource(`public/${clip.file}`);
  const res = await runClip(src, { tap: clip.tap, ballMetres: sportById(clip.sport).cm / 100, mark: null });
  const g = grade(clip, res.solved);
  if (g.pass) passed++;
  const r = res.read;
  console.log(`\n== ${clip.id}  ${g.pass ? 'PASS' : 'MISS'}  ${g.note}   (${(res.ms / 1000).toFixed(1)} s)`);
  console.log(`   snap ${res.snap ? `${res.snap.x.toFixed(1)},${res.snap.y.toFixed(1)} d ${res.snap.d.toFixed(2)} ${res.snap.smeared ? 'smeared' : ''}` : 'none'}; boundaries ${r.boundaries.map((b) => `${b.frame}${b.to > b.frame + 1 ? `-${b.to - 1}` : ""}${b.kind[0]}`).join(' ') || '-'}; moving ${r.moving}`);
  for (const c of g.checks) {
    console.log(`   answer ${c.answer.kmh}±${c.answer.pm} (${c.answer.from}-${c.answer.to}) → ${c.shot ? `${kmh(c.shot.top.v)} ±${kmh(c.shot.plusMinus)} ${c.shot.verdict}` : 'none'}: ${c.note}`);
  }
  for (const f of res.solved?.speeds.flights ?? []) {
    console.log(`   flight ${f.start}-${f.end} seen ${f.seen}/${f.frames} top ${kmh(f.top.v)} ±${kmh(f.plusMinus)} @${f.top.frame} px ${f.ballPx.toFixed(1)} ${f.shot ? `SHOT ${f.verdict}: ${f.why}` : ''}`);
  }
  if (showPath && res.solved) {
    console.log("");
    const lines: string[] = [];
    res.solved.ball.forEach((b, i) => {
      if (b) lines.push(`${i}${b.seen ? '' : '?'}:${b.x.toFixed(0)},${b.y.toFixed(0)},${b.d.toFixed(1)}`);
    });
    console.log('   path', lines.join(' '));
  }
}
console.log(`\n${passed} / ${clips.length} pass`);
