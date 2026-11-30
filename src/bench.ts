// The bench: clocked run in this browser on every clip that has an answer
// worked out by hand, one after another, with pass or miss and what's still
// wrong. Same pipeline and the same check as scripts/bench.ts in node.

import './style.css';
import { FrameSource, grade, Grade, runClip } from './core/bench';
import { BENCH, BenchClip, REAL } from './core/clips';
import type { Flight } from './core/speed';
import { fmtPlusMinus, fmtSpeed, sportById, Unit, unitOf, UNITS } from './core/sports';
import { Clip } from './media/clip';

const $ = (id: string) => document.getElementById(id)!;

interface Row {
  clip: BenchClip;
  state: 'wait' | 'run' | 'done' | 'error';
  frac: number;
  grade: Grade | null;
  error: string;
}

const rows: Row[] = BENCH.map((clip) => ({ clip, state: 'wait', frac: 0, grade: null, error: '' }));
let unit = (localStorage.getItem('clocked.unit') as Unit) || 'kmh';
let running = false;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The answer a row leads with: the fastest one (the drawn clip has three). */
function lead(c: BenchClip) {
  return c.answers.reduce((a, b) => (b.kmh > a.kmh ? b : a));
}

function speed(kmh: number) {
  return fmtSpeed(kmh / 3.6, unit);
}

function rowHtml(r: Row): string {
  const c = r.clip;
  const a = lead(c);
  const ul = unitOf(unit).label;
  const href = c.id === 'drawn' ? './' : `./?clip=${c.id}`;
  const check = r.grade?.checks.find((x) => x.answer === a) ?? null;
  const shot: Flight | null = check?.shot ?? null;
  let reads: string;
  if (r.state === 'done' && shot) {
    const rough = shot.verdict === 'rough';
    reads = `<div class="num ${rough ? 'rough' : ''}">${rough ? '≈' : ''}${fmtSpeed(shot.top.v, unit)}<small>${ul}</small></div><div class="how">${rough ? 'rough' : 'good read'} ± ${fmtPlusMinus(shot.plusMinus, unit)}${rough ? ` · ${shot.seen} frames` : ''}</div>`;
  } else if (r.state === 'done') reads = `<div class="num todo">none</div><div class="how">no shot found there</div>`;
  else if (r.state === 'error') reads = `<div class="num todo">—</div>`;
  else reads = `<div class="num todo">—</div>`;
  let result: string;
  if (r.state === 'wait') result = `<span class="pill2 wait">to check</span>`;
  else if (r.state === 'run') result = `<span class="pill2 wait">checking · ${Math.round(r.frac * 100)}%</span><div class="bar"><i style="width:${(r.frac * 100).toFixed(0)}%"></i></div>`;
  else if (r.state === 'error') result = `<span class="pill2 miss">miss</span><p class="bad">${esc(r.error)}</p>`;
  else {
    const g = r.grade!;
    result = `<span class="pill2 ${g.pass ? 'pass' : 'miss'}">${g.pass ? 'pass' : 'miss'}</span><p class="${g.pass ? '' : 'bad'}">${esc(g.note)}</p>${
      c.still && !(g.pass && g.checks.every((x) => x.shot?.verdict === 'good')) ? `<p class="still">still: ${esc(c.still)}</p>` : ''
    }`;
  }
  return `<div class="brow" data-clip="${c.id}">
    <a class="th" href="${href}" style="background-image:url(./${c.thumb})" aria-label="open ${esc(c.title)}"></a>
    <div><a class="t" href="${href}">${esc(c.title)}</a><span class="m">${esc(c.meta)}</span></div>
    <div><div class="num">${speed(a.kmh)}<small>${ul}</small></div><div class="how">${a.pm ? `± ${speed(a.pm)} · ` : ''}${esc(a.how)}</div></div>
    <div>${reads}</div>
    <div class="st">${result}</div>
  </div>`;
}

function render() {
  $('rows').innerHTML = rows.map(rowHtml).join('');
  const done = rows.filter((r) => r.state === 'done' || r.state === 'error');
  const passed = rows.filter((r) => r.grade?.pass).length;
  $('score').innerHTML = done.length ? `${passed}<small> / ${rows.length}</small>` : `…<small> / ${rows.length}</small>`;
  $('scoreNote').textContent = done.length === rows.length ? 'pass today' : `checking ${Math.min(rows.length, done.length + 1)} of ${rows.length}`;
  $('units').innerHTML = UNITS.map((u) => `<button type="button" role="radio" aria-checked="${u.id === unit}" data-unit="${u.id}">${u.label}</button>`).join('');
  ($('again') as HTMLButtonElement).disabled = running;
}

function renderFound() {
  const credits = REAL.map(
    (c) =>
      `<li><a href="${c.credit!.page}" target="_blank" rel="noopener">${esc(c.title)}</a>: ${esc(c.credit!.author)}, ${
        c.credit!.licenceUrl.includes('creativecommons') ? `<a href="${c.credit!.licenceUrl}" target="_blank" rel="noopener">${esc(c.credit!.licence)}</a>` : esc(c.credit!.licence)
      }; ${esc(c.credit!.changes)}</li>`,
  ).join('');
  $('found').innerHTML = `<span class="eyebrow">since the first run</span>
    <h3>four things fixed</h3>
    <ol>
      <li><b>patterned balls are measured whole</b>the dark panels count as ball, even at its edge. the near penalty's ball reads 15 px wide now, not 13, so its speed isn't 15% high.</li>
      <li><b>it follows the kick and the blur</b>at 100 km/h the ball smears into a long streak. it now looks for a steady, fast path leaving the spot where the ball sat, and reads the ball's size across the streak.</li>
      <li><b>no good read on something else</b>a shot has to fly for 4 frames and start where the ball was. a one-frame jump, an impossible speed, or a ball it picked up by itself after the camera swung is never a good read.</li>
      <li><b>a camera swing is one moment</b>the phone whipping round after the goal is one stretch it leaves out, not 13 cuts.</li>
    </ol>
    <div class="note"><b>and:</b> clips that repeat every 6th frame (25 fps saved as 30) are timed by their real frames, and an .ogv file gets a plain message, since chrome can't play them.</div>
    <span class="eyebrow">still wrong</span>
    <ul class="still-list">${REAL.filter((c) => c.still).map((c) => `<li><b>${esc(c.title)}</b>${esc(c.still!)}</li>`).join('')}</ul>
    <span class="eyebrow">the clips</span>
    <ul class="credits">${credits}</ul>
    <p class="aside-note">no radar speeds come with open clips, so the answers check the right range, not the exact km/h.</p>`;
}

function clipSource(clip: Clip): FrameSource {
  const k = Math.min(1, 1920 / clip.info.width);
  return {
    width: Math.round(clip.info.width * k) & ~1,
    height: Math.round(clip.info.height * k) & ~1,
    each: (w, h, fn) => clip.each(w, h, fn),
  };
}

async function check(r: Row) {
  r.state = 'run';
  r.frac = 0;
  render();
  let clip: Clip | null = null;
  try {
    const res = await fetch(`./${r.clip.file}`);
    if (!res.ok) throw new Error("couldn't load the clip");
    const blob = await res.blob();
    clip = await Clip.open(new File([blob], r.clip.file.split('/').pop()!, { type: 'video/mp4' }));
    let last = 0;
    const out = await runClip(clipSource(clip), { tap: r.clip.tap, ballMetres: sportById(r.clip.sport).cm / 100, mark: null }, (f) => {
      r.frac = f;
      if (performance.now() - last > 200) {
        last = performance.now();
        render();
      }
    });
    if (!out.solved) throw new Error("couldn't find the ball at the tap");
    r.grade = grade(r.clip, out.solved);
    r.state = 'done';
  } catch (e) {
    r.state = 'error';
    r.error = (e as Error).message || 'something went wrong';
  } finally {
    clip?.dispose();
  }
  render();
}

async function runAll() {
  if (running) return;
  running = true;
  for (const r of rows) {
    r.state = 'wait';
    r.grade = null;
  }
  render();
  for (const r of rows) await check(r);
  running = false;
  render();
}

document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-unit],#again');
  if (!el) return;
  if (el.dataset.unit) {
    unit = el.dataset.unit as Unit;
    localStorage.setItem('clocked.unit', unit);
    render();
    return;
  }
  runAll();
});

$('facts').textContent = `${BENCH.length} clips · wikimedia commons · open licences`;
$('when').textContent = `checked in this browser · ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).toLowerCase()}`;
renderFound();
render();
runAll();

// for tests
(window as unknown as { bench: unknown }).bench = { rows };
