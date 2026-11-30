// clocked: drop a clip, tap the ball, see how fast it went.
//
// The page moves through four steps: empty → scale (tap the ball, maybe mark
// a distance) → measuring → result. While the user checks the scale, the clip
// is already being read in the background (camera moves and cuts), so
// pressing measure only has to look for the ball.

import './style.css';
import { CameraRead, CameraReader, MarkIn, Pick, readSize, scaleAgreement, scanFrame, solve, Solved } from './core/analysis';
import { Blob as BallBlob, Snap, snapBall } from './core/ball';
import { apply, zoomOf } from './core/camera';
import { fmtPlusMinus, fmtSpeed, fmtTime, sportById, SPORTS, Unit, unitOf, UNITS } from './core/sports';
import { headlineShot, type Flight } from './core/speed';
import type { Anchor } from './core/track';
import { REAL, type BenchClip } from './core/clips';
import { breathe, Clip } from './media/clip';
import { download, renderVideo, speedsCsv } from './ui/export';
import { drawGraph, GraphLayout } from './ui/graph';
import { drawMark, drawPick, drawResult, ResultScene, View } from './ui/overlay';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const app = $('app');
const video = $<HTMLVideoElement>('video');
const overlay = $<HTMLCanvasElement>('overlay');
const graph = $<HTMLCanvasElement>('graph');
const stage = $('stage');

type Phase = 'empty' | 'scale' | 'measuring' | 'result';
type Tool = 'ball' | 'mark' | 'fix';

interface MarkState {
  a: [number, number] | null;
  b: [number, number] | null;
  metres: number | null;
  label: string;
  time: number;
}

interface PickState extends Pick {
  snap: Snap;
  canvas: HTMLCanvasElement;
  time: number;
}

const S = {
  phase: 'empty' as Phase,
  clip: null as Clip | null,
  name: '',
  url: '',
  procW: 0,
  procH: 0,
  times: [] as number[],
  read: null as CameraRead | null,
  reading: null as Promise<void> | null,
  readFrac: 0,
  sport: localStorage.getItem('clocked.sport') || 'soccer',
  customCm: Number(localStorage.getItem('clocked.cm')) || 0,
  pick: null as PickState | null,
  mark: { a: null, b: null, metres: null, label: '', time: 0 } as MarkState,
  tool: 'ball' as Tool,
  blobs: null as BallBlob[][] | null,
  blobsFor: null as PickState | null,
  measureFrac: 0,
  taps: [] as Anchor[],
  solved: null as Solved | null,
  selected: 0,
  unit: (localStorage.getItem('clocked.unit') as Unit) || 'kmh',
  frame: 0,
  rate: 1,
  hint: '',
  hintWarn: false,
  saving: -1,
  error: '',
  /** one of the real clips, when that's what's open */
  real: null as BenchClip | null,
};

let graphLayout: GraphLayout | null = null;
let readAbort: AbortController | null = null;

// ---------- time and frames ----------

function fps() {
  return S.clip?.info.fps || 30;
}

function frameAt(t: number): number {
  const ts = S.times;
  if (!ts.length) return Math.max(0, Math.round(t * fps()));
  let lo = 0;
  let hi = ts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ts[mid] <= t + 1e-4) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function frameCount() {
  return S.times.length || S.clip?.info.frames || 0;
}

function seekFrame(i: number) {
  const n = frameCount();
  i = Math.max(0, Math.min(n - 1, i));
  S.frame = i;
  if (!video.paused) video.pause();
  const t = S.times.length ? S.times[i] + 0.3 * ((S.times[i + 1] ?? S.times[i] + 1 / fps()) - S.times[i]) : (i + 0.3) / fps();
  video.currentTime = t;
  scheduleDraw();
}

function syncFrameFromVideo(mediaTime?: number) {
  S.frame = frameAt(mediaTime ?? video.currentTime);
  scheduleDraw();
}

type RVFC = HTMLVideoElement & { requestVideoFrameCallback?: (cb: (n: number, m: { mediaTime: number }) => void) => number };
function watchPlayback() {
  const v = video as RVFC;
  if (v.requestVideoFrameCallback) {
    const tick = (_n: number, m: { mediaTime: number }) => {
      syncFrameFromVideo(m.mediaTime);
      if (!video.paused) v.requestVideoFrameCallback!(tick);
    };
    v.requestVideoFrameCallback(tick);
  } else {
    const loop = () => {
      syncFrameFromVideo();
      if (!video.paused) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}

video.addEventListener('play', () => {
  $('controls').classList.add('playing');
  watchPlayback();
});
video.addEventListener('pause', () => $('controls').classList.remove('playing'));
video.addEventListener('seeked', () => scheduleDraw());

// ---------- opening a clip ----------

async function openFile(file: File) {
  reset();
  S.error = '';
  try {
    const clip = await Clip.open(file);
    S.clip = clip;
    S.name = file.name;
    const scale = Math.min(1, 1920 / clip.info.width);
    S.procW = Math.round(clip.info.width * scale) & ~1;
    S.procH = Math.round(clip.info.height * scale) & ~1;
    S.url = URL.createObjectURL(file);
    video.src = S.url;
    video.playbackRate = S.rate;
    await new Promise<void>((res, rej) => {
      video.onloadeddata = () => res();
      video.onerror = () => rej(new Error("this browser can't show that video"));
    });
    stage.style.aspectRatio = `${clip.info.width} / ${clip.info.height}`;
    S.phase = 'scale';
    S.tool = 'ball';
    S.frame = 0;
    renderAll();
    S.reading = readClip();
  } catch (e) {
    reset();
    S.phase = 'empty';
    S.error = /\.(ogv|ogg|ogm)$/i.test(file.name) || file.type === 'video/ogg'
      ? "chrome can't play .ogv files (the theora video in them). make it an mp4 first, for example with handbrake or ffmpeg, then drop that here."
      : `couldn't open that clip: ${(e as Error).message || 'unknown problem'}. mp4, mov and webm files work best.`;
    renderAll();
  }
}

/** One of the real clips: load it, pick its sport, and stop on a frame where the ball is clear. */
async function openReal(c: BenchClip) {
  S.error = '';
  setHint('loading the clip…');
  try {
    const res = await fetch(`./${c.file}`);
    if (!res.ok) throw new Error('missing');
    const blob = await res.blob();
    await openFile(new File([blob], c.file.split('/').pop()!, { type: 'video/mp4' }));
    if (!S.clip) return;
    S.real = c;
    S.sport = c.sport;
    localStorage.setItem('clocked.sport', S.sport);
    video.currentTime = (c.tap.frame + 0.3) / fps();
    setHint('the ball is clear on this frame. tap it');
    renderAll();
  } catch {
    S.error = "couldn't load that clip";
    setHint('');
    renderAll();
  }
}

function reset() {
  readAbort?.abort();
  S.clip?.dispose();
  if (S.url) URL.revokeObjectURL(S.url);
  video.removeAttribute('src');
  video.load();
  Object.assign(S, {
    phase: 'empty',
    clip: null,
    url: '',
    times: [],
    read: null,
    reading: null,
    readFrac: 0,
    pick: null,
    mark: { a: null, b: null, metres: null, label: '', time: 0 },
    blobs: null,
    blobsFor: null,
    measureFrac: 0,
    taps: [],
    solved: null,
    selected: 0,
    frame: 0,
    hint: '',
    saving: -1,
    real: null,
  });
}

/** Pass 1, in the background: follow the camera, find the cuts. */
async function readClip() {
  const clip = S.clip!;
  const reader = new CameraReader(S.procW, S.procH);
  const [rw, rh] = readSize(S.procW, S.procH);
  readAbort = new AbortController();
  const signal = readAbort.signal;
  const times: number[] = [];
  let last = 0;
  await clip.each(
    rw,
    rh,
    (img, t, i) => {
      reader.push(img, t);
      times.push(t);
      S.readFrac = Math.min(0.99, (i + 1) / Math.max(1, clip.info.frames));
      if (performance.now() - last > 120) {
        last = performance.now();
        renderCards();
      }
    },
    signal,
  );
  if (signal.aborted || S.clip !== clip) return;
  S.times = times;
  S.read = reader.finish();
  S.readFrac = 1;
  if (S.pick) S.pick.frame = frameAt(S.pick.time);
  S.frame = frameAt(video.currentTime);
  renderAll();
}

// ---------- the scale ----------

function ballCm() {
  const s = sportById(S.sport);
  return s.id === 'other' ? S.customCm : s.cm;
}

async function grabFrame(): Promise<{ canvas: HTMLCanvasElement; img: ImageData }> {
  if (video.seeking) await new Promise((r) => video.addEventListener('seeked', r, { once: true }));
  const canvas = document.createElement('canvas');
  canvas.width = S.procW;
  canvas.height = S.procH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(video, 0, 0, S.procW, S.procH);
  return { canvas, img: ctx.getImageData(0, 0, S.procW, S.procH) };
}

async function pickBall(x: number, y: number) {
  video.pause();
  const { canvas, img } = await grabFrame();
  const snap = snapBall(img, x, y);
  if (!snap) {
    setHint("couldn't find a ball there. tap right on it, on a frame where it's clear", true);
    return;
  }
  const time = video.currentTime;
  S.pick = { frame: frameAt(time), x: snap.x, y: snap.y, d: snap.d, look: snap.look, snap, canvas, time };
  setHint(snap.smeared ? "the ball looks smeared here. if the size looks wrong, pick it on a frame where it's slower" : '', snap.smeared);
  renderAll();
}

function markStage(): { px: number; ok: boolean } | null {
  const m = S.mark;
  if (!m.a || !m.b) return null;
  const raw = Math.hypot(m.a[0] - m.b[0], m.a[1] - m.b[1]);
  return { px: raw, ok: raw > 4 };
}

/** How far apart the ball's size and the marked distance put the scale, allowing for zoom between the two frames. */
function agreement(): number | null {
  const ms = markStage();
  if (!S.pick || !ms || !S.mark.metres || !ballCm()) return null;
  let markPx = ms.px;
  let pickD = S.pick.d;
  if (S.read) {
    const fm = S.read.frames[frameAt(S.mark.time)];
    const fp = S.read.frames[S.pick.frame];
    if (fm && fp && fm.seg === fp.seg) {
      markPx *= zoomOf(fm.H);
      pickD *= zoomOf(fp.H);
    }
  }
  return scaleAgreement(pickD, ballCm() / 100, markPx, S.mark.metres);
}

function markIn(): MarkIn | null {
  const m = S.mark;
  if (!m.a || !m.b || !m.metres) return null;
  return { frame: frameAt(m.time), a: m.a, b: m.b, metres: m.metres };
}

// ---------- measuring ----------

async function measure() {
  if (!S.pick || !S.clip || !ballCm()) return;
  video.pause();
  S.phase = 'measuring';
  S.measureFrac = 0;
  renderAll();
  if (!S.read) await S.reading;
  if (!S.read) return;
  S.pick.frame = frameAt(S.pick.time);
  if (S.blobsFor !== S.pick || !S.blobs) {
    const blobs: BallBlob[][] = [];
    const pick = S.pick;
    const read = S.read;
    let last = 0;
    await S.clip.each(S.procW, S.procH, (img, _t, i) => {
      if (i < read.frames.length) blobs[i] = scanFrame(img, read, pick, i);
      S.measureFrac = (i + 1) / read.frames.length;
      if (performance.now() - last > 100) {
        last = performance.now();
        renderSide();
      }
    });
    S.blobs = blobs;
    S.blobsFor = pick;
    S.taps = [];
  }
  await breathe();
  runSolve();
  const shots = S.solved!.speeds.shots;
  const best = headlineShot(shots);
  S.selected = best ? best.n : 0;
  S.phase = 'result';
  S.tool = 'ball';
  renderAll();
  if (best) seekFrame(Math.round((best.top.frame + best.end) / 2));
}

/** The pick, moved onto the matching blob of the scan (same pixels, same frame numbering). */
function anchoredPick(): Pick {
  const p = S.pick!;
  const blobs = S.blobs!;
  let best = { frame: p.frame, x: p.x, y: p.y, d: p.d, dist: Infinity };
  for (const f of [p.frame, p.frame - 1, p.frame + 1]) {
    for (const b of blobs[f] ?? []) {
      const dist = Math.hypot(b.x - p.x, b.y - p.y) + (f === p.frame ? 0 : 1);
      if (dist < 1.5 * p.d + 2 && dist < best.dist) best = { frame: f, x: b.x, y: b.y, d: b.d, dist };
    }
  }
  return { frame: best.frame, x: best.x, y: best.y, d: best.d, look: p.look };
}

function runSolve() {
  if (!S.read || !S.blobs || !S.pick) return;
  S.solved = solve({
    read: S.read,
    blobs: S.blobs,
    pick: anchoredPick(),
    taps: S.taps,
    ballMetres: ballCm() / 100,
    mark: markIn(),
    width: S.procW,
    height: S.procH,
  });
}

async function fixBall(x: number, y: number) {
  if (!S.blobs) return;
  video.pause();
  const i = S.frame;
  const { img } = await grabFrame();
  const snap = snapBall(img, x, y);
  // prefer the scan's own blob there, so it matches what the tracker sees
  const near = (S.blobs[i] ?? []).filter((b) => Math.hypot(b.x - x, b.y - y) < Math.max(12, 2 * (S.pick?.d ?? 8))).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
  const at = near ?? snap;
  if (!at) {
    setHint("couldn't find a ball there. tap right on it", true);
    return;
  }
  S.taps = S.taps.filter((t) => t.frame !== i);
  S.taps.push({ frame: i, x: at.x, y: at.y, d: at.d, user: true });
  runSolve();
  S.tool = 'ball';
  setHint('');
  renderAll();
}

// ---------- drawing ----------

function view(): View {
  const cw = stage.clientWidth;
  const ch = stage.clientHeight;
  const vw = S.procW || 16;
  const vh = S.procH || 9;
  const k = Math.min(cw / vw, ch / vh);
  const w = vw * k;
  const h = vh * k;
  return { ox: (cw - w) / 2, oy: (ch - h) / 2, k, w, h };
}

function scene(): ResultScene | null {
  if (!S.read || !S.solved) return null;
  return {
    read: S.read,
    solved: S.solved,
    unit: S.unit,
    launch: sportById(S.sport).launch,
    mark: markIn(),
    selected: S.solved.speeds.shots.find((s) => s.n === S.selected) ?? null,
  };
}

let drawQueued = false;
function scheduleDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    draw();
  });
}

function draw() {
  if (S.phase === 'empty') return;
  const dpr = window.devicePixelRatio || 1;
  const cw = stage.clientWidth;
  const ch = stage.clientHeight;
  if (overlay.width !== Math.round(cw * dpr) || overlay.height !== Math.round(ch * dpr)) {
    overlay.width = Math.round(cw * dpr);
    overlay.height = Math.round(ch * dpr);
  }
  const ctx = overlay.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  const v = view();
  const sc = scene();
  if (S.phase === 'result' && sc) {
    drawResult(ctx, v, S.frame, sc);
  } else {
    if (S.mark.a) drawMark(ctx, v, S.read, S.frame, { frame: frameAt(S.mark.time), a: S.mark.a, b: S.mark.b ?? undefined, metres: S.mark.metres ?? undefined });
    if (S.pick && Math.abs(video.currentTime - S.pick.time) < 0.5 / fps()) {
      // keep the magnifier off the marked distance's dots and label
      const avoid = [S.mark.a, S.mark.b]
        .filter((p): p is [number, number] => !!p)
        .map((p) => ({ x: v.ox + v.k * p[0] - 12, y: v.oy + v.k * p[1] - 12, w: 24, h: 24 }));
      if (S.mark.a && S.mark.b) {
        const mx = v.ox + (v.k * (S.mark.a[0] + S.mark.b[0])) / 2;
        const my = v.oy + (v.k * (S.mark.a[1] + S.mark.b[1])) / 2;
        avoid.push({ x: mx - 55, y: my - 52, w: 110, h: 36 });
      }
      drawPick(ctx, v, S.pick.snap, S.pick.canvas, ballCm(), avoid);
    }
  }
  if (!$('graphWrap').hidden) {
    graphLayout = drawGraph(graph, {
      duration: S.clip?.info.duration ?? 0,
      times: S.times,
      read: S.read,
      solved: S.phase === 'result' ? S.solved : null,
      unit: S.unit,
      selected: S.selected,
      frame: S.frame,
      time: video.currentTime,
    });
  }
  renderBadges();
}

function renderBadges() {
  const cam = $('badgeCam');
  const fr = $('badgeFrame');
  const show = S.phase !== 'empty';
  cam.hidden = !show;
  fr.hidden = !show;
  if (!show) return;
  const n = frameCount();
  fr.innerHTML = `<span class="dim">frame</span> ${S.frame + 1} <span class="dim">/ ${n || '…'}</span>`;
  let html = '';
  const f = S.read?.frames[S.frame];
  if (S.phase === 'scale' || S.phase === 'measuring') {
    html = `<span class="dot red"></span>${video.paused ? 'paused' : 'playing'} <span class="dim wide">· ${fmtTime(video.currentTime, true)}</span>`;
  } else if (f) {
    const swing = S.read!.boundaries.find((b) => b.to - b.frame > 1 && S.frame >= b.frame && S.frame < b.to);
    const lost = !swing && !f.ok && S.frame > 0 && S.read!.boundaries.some((b) => b.frame === S.frame);
    const moving = Number.isFinite(f.pan) && f.pan > 0.6;
    if (swing) html = `<span class="dot amber"></span>camera swinging <span class="dim wide">· too fast to follow</span>`;
    else if (lost) html = `<span class="dot amber"></span>new camera shot`;
    else if (f.blind) html = `<span class="dot amber"></span>camera <span class="dim">· too plain to follow, taken as still</span>`;
    else if (moving) html = `<span class="dot"></span>camera moving <span class="dim wide">· locked to ${f.inliers} spots</span>`;
    else html = `<span class="dot"></span>camera still`;
  }
  cam.innerHTML = html;
  cam.hidden = !html;
}

// ---------- the panels ----------

const ICON = {
  good: `<svg class="icon good" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="M7 12.5l3.3 3.3L17 9" stroke="#0b0b0a" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  rough: `<svg class="icon rough" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2 23.2 21.6H.8z" fill="currentColor"/><path d="M6.5 16.4c1.2-1.2 2.3-1.2 3.5 0s2.3 1.2 3.5 0 2.3-1.2 3.5 0M8.5 12.6c1-1 2-1 3 0s2 1 3 0" stroke="#0b0b0a" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>`,
  wait: `<svg class="icon wait spin" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.4" fill="none" stroke-dasharray="40 20" stroke-linecap="round"/></svg>`,
  tap: `<svg class="icon wait" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2" fill="none"/><circle cx="12" cy="12" r="3.2" fill="currentColor"/></svg>`,
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function renderAll() {
  app.className = `phase-${S.phase}`;
  $('drop').hidden = S.phase !== 'empty';
  $('newClip').hidden = S.phase === 'empty';
  $('controls').hidden = S.phase === 'empty';
  $('fixBtn').hidden = S.phase !== 'result';
  $('fixBtn').setAttribute('aria-pressed', String(S.tool === 'fix'));
  $('graphWrap').hidden = S.phase === 'empty';
  $('real').hidden = S.phase !== 'empty';
  $('graphTitle').textContent = S.phase === 'result' ? `ball speed through the clip · ${unitOf(S.unit).label}` : 'the clip';
  $('cards').hidden = S.phase === 'empty' || S.phase === 'result';
  $('dropError').hidden = !S.error;
  $('dropError').textContent = S.error;
  stage.classList.toggle('tapping', S.phase === 'scale' || S.tool === 'fix');
  renderMeta();
  renderUnits();
  renderCards();
  renderSide();
  renderHint();
  scheduleDraw();
}

function renderMeta() {
  const c = S.clip;
  $('meta').innerHTML = c
    ? `<span class="name">${esc(S.real ? S.real.title : S.name)}</span><span class="facts">${fmtTime(c.info.duration, false)} · ${Math.round(c.info.fps * 100) / 100} fps · ${c.info.width}×${c.info.height}${
        S.real?.credit ? ` · <a href="${S.real.credit.page}" target="_blank" rel="noopener">${esc(S.real.credit.author.split(',')[0].split(' (')[0])}, ${esc(S.real.credit.licence)}</a>` : ''
      }</span>`
    : '';
}

/** The row of real clips on the first page, with their credits. */
function renderReal() {
  $('realGrid').innerHTML = REAL.map(
    (c) => `<button class="real-card" type="button" data-real="${c.id}">
      <span class="thumb" style="background-image:url(./${c.thumb})"><span class="chip2">${esc(c.chip)}</span></span>
      <b>${esc(c.title)}</b><span class="m">${esc(c.meta)}</span><span class="c">commons · ${esc(c.credit?.licence ?? '')}</span>
    </button>`,
  ).join('');
  $('realCredit').innerHTML = `clips from wikimedia commons, cut short and made mp4: ${REAL.map(
    (c) => `<a href="${c.credit!.page}" target="_blank" rel="noopener">${esc(c.title.split(',')[0])} by ${esc(c.credit!.author.split(' (')[0])}</a> (${esc(c.credit!.licence)})`,
  ).join(', ')}.`;
}

function renderUnits() {
  $('units').hidden = S.phase === 'empty';
  $('units').innerHTML = UNITS.map(
    (u) => `<button type="button" role="radio" aria-checked="${u.id === S.unit}" data-unit="${u.id}">${u.label}</button>`,
  ).join('');
}

function setHint(text: string, warn = false) {
  S.hint = text;
  S.hintWarn = warn;
  renderHint();
}

function renderHint() {
  const h = $('hint');
  let text = S.hint;
  let warn = S.hintWarn;
  if (!text) {
    warn = false;
    if (S.phase === 'scale' && S.tool === 'ball') text = S.pick ? 'tap the ball again to pick it on another frame' : 'pause where the ball is clear, then tap it';
    if (S.phase === 'scale' && S.tool === 'mark') {
      text = !S.mark.a ? 'tap a spot you know the distance from' : !S.mark.b ? 'now tap the second spot' : 'drag a dot to fix it · tap elsewhere to start again';
    }
    if (S.phase === 'result' && S.tool === 'fix') text = 'tap the ball in this frame to put the path back on it';
  }
  h.hidden = !text;
  h.textContent = text;
  h.classList.toggle('warn', warn);
}

function card(icon: string, title: string, text: string) {
  return `<div class="card"><h3>${icon}${title}</h3><p>${text}</p></div>`;
}

function renderCards() {
  const el = $('cards');
  if (S.phase !== 'scale' && S.phase !== 'measuring') {
    el.innerHTML = '';
    return;
  }
  const p = S.pick;
  const ball = p
    ? p.snap.smeared
      ? card(ICON.rough, 'found the ball, smeared', `${p.d.toFixed(1)} px wide at ${fmtTime(p.time, true)}. a sharper frame reads its size better`)
      : card(ICON.good, 'found the ball', `${p.d.toFixed(1)} px wide, at ${fmtTime(p.time, true)}`)
    : card(ICON.tap, 'tap the ball', 'pause where it’s clear and tap it. its size sets the scale');
  const r = S.read;
  const cam = r
    ? r.moving
      ? card(ICON.good, 'camera moves', `following ${r.spots} spots in the background, so its pans and zooms don't count as ball speed`)
      : card(ICON.good, 'camera still', 'nothing to take out')
    : card(ICON.wait, 'reading the clip', `following the camera · ${Math.round(S.readFrac * 100)}%`);
  // a one-frame break is a cut; a longer one is the camera swinging too fast to follow
  const all = r ? r.boundaries : [];
  const cuts = all.filter((b) => b.to - b.frame <= 1);
  const swings = all.filter((b) => b.to - b.frame > 1);
  const when = (bs: typeof all) => `${bs.slice(0, 3).map((b) => fmtTime(b.t, true)).join(', ')}${bs.length > 3 ? '…' : ''}`;
  const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`;
  let cutCard: string;
  if (!r) cutCard = card(ICON.wait, 'looking for cuts', 'where the picture jumps to another camera');
  else if (!all.length) cutCard = card(ICON.good, 'no camera cuts', 'one camera shot from start to end');
  else if (!swings.length) cutCard = card(ICON.good, plural(cuts.length, 'camera cut'), `at ${when(cuts)}, each side measured on its own`);
  else {
    const s0 = swings[0];
    const long = `${(s0.toT - s0.t + 1 / fps()).toFixed(1)} s`;
    const title = cuts.length ? `${plural(cuts.length, 'cut')}, ${plural(swings.length, 'swing')}` : swings.length > 1 ? `camera swung ${swings.length} times` : 'camera swung away once';
    cutCard = card(
      ICON.good,
      title,
      `${swings.length > 1 ? `at ${when(swings)}` : `at ${fmtTime(s0.t, true)} for ${long}`}, too fast to follow, so it's left out and each side is measured on its own`,
    );
  }
  el.innerHTML = ball + cam + cutCard;
}

function renderSide() {
  if (S.phase === 'empty') return renderSideEmpty();
  if (S.phase === 'scale') return renderSideScale();
  if (S.phase === 'measuring') return renderSideMeasuring();
  return renderSideResult();
}

function renderSideEmpty() {
  $('summary').innerHTML = `<div class="scale">
    <span class="eyebrow">how it works</span>
    <h2>how fast did the ball go?</h2>
    <p class="lead">a page you open when you have a clip. it follows the ball and the camera, and gives each shot a top speed with an honest ± range.</p>
    <div class="step"><div class="step-head"><span class="n">1</span><h3>drop a clip</h3></div><p class="lead">a phone clip, a tv replay, a download. any sport.</p></div>
    <div class="step"><div class="step-head"><span class="n">2</span><h3>tap the ball</h3></div><p class="lead">its known size sets the scale. tap two spots you know the distance between to make it sharper.</p></div>
    <div class="step"><div class="step-head"><span class="n">3</span><h3>measure</h3></div><p class="lead">the path drawn on the video, a speed graph you can scrub, and a top speed for every shot, each marked good read or rough.</p></div>
  </div>`;
  $('shots').innerHTML = '';
  $('actions').innerHTML = '';
}

function renderSideScale() {
  const sp = sportById(S.sport);
  const agree = agreement();
  const ms = markStage();
  const balls = SPORTS.map((s) => {
    const on = s.id === S.sport;
    if (s.id === 'other') {
      return `<div class="ball" role="radio" aria-checked="${on}" data-sport="other" tabindex="0"><b>other</b>${
        on ? `<input id="customCm" type="number" inputmode="decimal" min="1" step="0.1" placeholder="size in cm" value="${S.customCm || ''}" aria-label="ball size in cm" />` : '<span>type it</span>'
      }</div>`;
    }
    return `<button type="button" class="ball" role="radio" aria-checked="${on}" data-sport="${s.id}"><b>${s.name}</b><span>${s.cm} cm</span></button>`;
  }).join('');
  const presets = sp.distances
    .map((d) => `<button type="button" class="chip" data-metres="${d.metres}" data-label="${esc(d.label)}" aria-pressed="${S.mark.metres === d.metres && S.mark.label === d.label}">${d.label} ${d.metres} m</button>`)
    .join('');
  let agreeHtml = '';
  if (agree !== null) {
    const pct = Math.round(agree * 100);
    agreeHtml =
      agree <= 0.1
        ? `<div class="agree"><h3>${ICON.good}ball and mark agree<span class="aside">${pct}% apart</span></h3><p>close enough to trust, so the mark sharpens the scale. if they were far apart, it would ask you to check the dots.</p></div>`
        : `<div class="agree"><h3>${ICON.rough}ball and mark disagree<span class="aside">${pct}% apart</span></h3><p>check the dots sit on the right spots and the distance is right. the ball might also be much nearer or further than the marked spots. clear the mark to go by the ball alone.</p></div>`;
  } else if (S.mark.a && S.mark.b && !S.mark.metres) {
    agreeHtml = `<div class="agree"><h3>${ICON.tap}how far apart are the dots?</h3><p>type the distance, or pick one above.</p></div>`;
  }
  $('summary').innerHTML = `<div class="scale">
    <span class="eyebrow">before it measures</span>
    <h2>check the scale</h2>
    <p class="lead">speed needs a real size. it reads one off the ball, and a distance you mark makes it sharper.</p>
    <div class="step">
      <div class="step-head"><span class="n">1</span><h3>what ball is it?</h3></div>
      <div class="balls" role="radiogroup" aria-label="ball">${balls}</div>
    </div>
    <div class="step">
      <div class="step-head"><span class="n">2</span><h3>mark a distance</h3><span class="aside">optional</span></div>
      <div class="field"><label for="metres">between the dots</label><input id="metres" type="number" inputmode="decimal" min="0" step="0.01" placeholder="—" value="${S.mark.metres ?? ''}" /><span class="unit">m</span></div>
      <div class="chips">${presets}<button type="button" class="chip link" data-act="markTool" aria-pressed="${S.tool === 'mark'}">${ms ? 'move the dots' : 'tap two spots'}</button>${
        S.mark.a ? '<button type="button" class="chip link" data-act="clearMark">clear</button>' : ''
      }</div>
    </div>
    ${agreeHtml}
  </div>`;
  $('shots').innerHTML = '';
  const ready = !!S.pick && ballCm() > 0;
  $('actions').innerHTML = `<button type="button" class="btn go" data-act="measure" ${ready ? '' : 'disabled'}>${
    !S.pick ? 'tap the ball first' : !ballCm() ? 'type the ball size' : 'measure'
  }</button>`;
}

function renderSideMeasuring() {
  const reading = !S.read;
  const frac = reading ? S.readFrac * 0.4 : 0.4 + 0.6 * S.measureFrac;
  const n = frameCount();
  $('summary').innerHTML = `<div class="scale">
    <span class="eyebrow">measuring</span>
    <h2>${reading ? 'reading the clip' : 'finding the ball'}</h2>
    <p class="lead">${reading ? 'following the camera and looking for cuts.' : 'looking for the ball in every frame, then joining it into a path.'}</p>
    <div class="progress" role="progressbar" aria-valuenow="${Math.round(frac * 100)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${(frac * 100).toFixed(1)}%"></i></div>
    <div class="progress-note">${reading ? `${Math.round(S.readFrac * 100)}%` : `frame ${Math.min(n, Math.round(S.measureFrac * n))} of ${n}`}</div>
  </div>`;
  $('shots').innerHTML = '';
  $('actions').innerHTML = '';
}

function dotsRow(n: number, cls = '') {
  return `<div class="speed-dots ${cls}" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<i style="opacity:${(0.25 + (0.75 * i) / (n - 1)).toFixed(2)}"></i>`).join('')}</div>`;
}

function renderSideResult() {
  const solved = S.solved!;
  const shots = solved.speeds.shots;
  const s = shots.find((x) => x.n === S.selected) ?? shots[0];
  const unit = S.unit;
  const ul = unitOf(unit).label;
  const sp = sportById(S.sport);
  const agree = agreement();
  const markRow = S.mark.metres && S.mark.a && S.mark.b
    ? `<div class="row"><span class="k">you marked</span><span class="v">${esc(S.mark.label || 'a distance')}, ${S.mark.metres} m</span><span class="n">${agree !== null ? `${Math.round(agree * 100)}% apart` : ''}</span></div>`
    : `<div class="row"><span class="k">you marked</span><span class="v">nothing</span><span class="n">optional</span></div>`;
  const scaleHtml = `<div class="scale-table"><span class="eyebrow">scale</span>
    <div class="row"><span class="k">ball size</span><span class="v">${sp.id === 'other' ? 'ball' : sp.ball}, ${ballCm()} cm</span><span class="n">${S.pick ? `${S.pick.d.toFixed(1)} px` : ''}</span></div>
    ${markRow}
    <button type="button" class="link" data-act="rescale">change the scale</button>
  </div>`;
  if (!s) {
    const seen = solved.ball.filter((b) => b?.seen).length;
    $('summary').innerHTML = `<div class="result">
      <span class="eyebrow">no shots found</span>
      <div class="none"><h3>it didn't see the ball move fast</h3><p>the ball was seen in ${seen} of ${frameCount()} frames. if it lost the ball, go to a frame where you can see it, press <b>fix the ball</b> and tap it.</p></div>
      ${scaleHtml}</div>`;
    $('shots').innerHTML = '';
    $('actions').innerHTML = `<button type="button" class="btn ghost" data-act="csv">speeds as csv</button>`;
    return;
  }
  const rough = s.verdict === 'rough';
  const others = UNITS.filter((u) => u.id !== unit).map((u) => `${fmtSpeed(s.top.v, u.id)} ${u.label}`);
  const also = [...others, `${fmtSpeed(s.last.v, unit)} ${ul} at the end`].join(' · ');
  $('summary').innerHTML = `<div class="result">
    <span class="eyebrow">shot ${s.n} of ${shots.length} · top speed</span>
    <div class="big"><span class="num">${rough ? '<span class="approx">≈</span>' : ''}${fmtSpeed(s.top.v, unit)}</span><span class="unit">${ul}</span></div>
    ${dotsRow(22, rough ? 'rough' : '')}
    <p class="also">${also}</p>
    <div class="verdict ${s.verdict}">
      <h3>${rough ? ICON.rough : ICON.good}${rough ? 'rough' : 'good read'}<span class="pm">± ${fmtPlusMinus(s.plusMinus, unit)} ${ul}</span></h3>
      <p>${esc(s.why)}.</p>
    </div>
    ${scaleHtml}
  </div>`;
  $('shots').innerHTML = `<span class="eyebrow">shots in this clip</span>${shots.map((x) => shotRow(x)).join('')}`;
  const saving = S.saving >= 0;
  $('actions').innerHTML = `<button type="button" class="btn primary" data-act="save" ${saving ? 'disabled' : ''}>${
    saving ? `saving · ${Math.round(S.saving * 100)}%` : 'save marked-up video'
  }</button><button type="button" class="btn ghost small" data-act="csv">speeds as csv</button>`;
}

function shotRow(x: Flight) {
  const rough = x.verdict === 'rough';
  const n = Math.max(4, Math.min(10, Math.round(x.seen / 5)));
  const mini = Array.from({ length: n }, (_, i) => `<i style="opacity:${(0.3 + (0.7 * i) / (n - 1)).toFixed(2)}"></i>`).join('');
  return `<button type="button" class="shot ${rough ? 'is-rough' : ''}" data-shot="${x.n}" aria-current="${x.n === S.selected}">
    <span class="n">${x.n}</span><span class="t">${fmtTime(x.first.t, true)}</span><span class="mini" aria-hidden="true">${mini}</span>
    <span class="v">${rough ? '≈' : ''}${fmtSpeed(x.top.v, S.unit)}<small>${unitOf(S.unit).label}</small></span>
    ${rough ? ICON.rough : ICON.good}
    ${rough ? `<span class="why">rough, ± ${fmtPlusMinus(x.plusMinus, S.unit)} · ${esc(x.why)}</span>` : ''}
  </button>`;
}

// ---------- input ----------

function stagePoint(e: PointerEvent): [number, number] {
  const r = stage.getBoundingClientRect();
  const v = view();
  return [(e.clientX - r.left - v.ox) / v.k, (e.clientY - r.top - v.oy) / v.k];
}

let dragging: 'a' | 'b' | null = null;

overlay.addEventListener('pointerdown', (e) => {
  if (S.phase === 'empty' || S.phase === 'measuring') return;
  const [x, y] = stagePoint(e);
  if (x < 0 || y < 0 || x > S.procW || y > S.procH) return;
  if (S.phase === 'result') {
    if (S.tool === 'fix') fixBall(x, y);
    else if (video.paused) video.play();
    else video.pause();
    return;
  }
  if (S.tool === 'mark') {
    video.pause();
    const k = view().k;
    const near = (p: [number, number] | null) => p && Math.hypot(p[0] - x, p[1] - y) * k < 18;
    if (near(S.mark.a)) dragging = 'a';
    else if (near(S.mark.b)) dragging = 'b';
    else if (!S.mark.a || (S.mark.a && S.mark.b)) {
      S.mark.a = [x, y];
      S.mark.b = null;
      S.mark.time = video.currentTime;
    } else {
      S.mark.b = [x, y];
      S.mark.time = video.currentTime;
    }
    overlay.setPointerCapture(e.pointerId);
    renderAll();
    return;
  }
  pickBall(x, y);
});

overlay.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const [x, y] = stagePoint(e);
  S.mark[dragging] = [x, y];
  scheduleDraw();
});

overlay.addEventListener('pointerup', () => {
  if (dragging) {
    dragging = null;
    renderAll();
  }
});

let scrubbing = false;
function scrubTo(e: PointerEvent) {
  if (!graphLayout || !S.clip) return;
  const r = graph.getBoundingClientRect();
  const t = graphLayout.toT(e.clientX - r.left);
  if (S.times.length) seekFrame(frameAt(t));
  else {
    video.pause();
    video.currentTime = Math.max(0, Math.min(S.clip.info.duration - 0.001, t));
  }
}

graph.addEventListener('pointerdown', (e) => {
  if (!graphLayout) return;
  const r = graph.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  const m = graphLayout.markers.find((mk) => Math.hypot(mk.x - x, mk.y - y) < 14);
  if (m) {
    selectShot(m.n);
    return;
  }
  scrubbing = true;
  graph.setPointerCapture(e.pointerId);
  scrubTo(e);
});
graph.addEventListener('pointermove', (e) => scrubbing && scrubTo(e));
graph.addEventListener('pointerup', () => (scrubbing = false));

function selectShot(n: number) {
  S.selected = n;
  const s = S.solved?.speeds.shots.find((x) => x.n === n);
  renderSide();
  if (s) seekFrame(s.top.frame);
}

function step(d: number) {
  if (!S.times.length) {
    video.pause();
    video.currentTime = Math.max(0, video.currentTime + d / fps());
    return;
  }
  seekFrame(S.frame + d);
}

document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  if (S.phase === 'empty') return;
  if (e.key === 'ArrowLeft') {
    step(-1);
    e.preventDefault();
  } else if (e.key === 'ArrowRight') {
    step(1);
    e.preventDefault();
  } else if (e.key === ' ' && t.tagName !== 'BUTTON') {
    if (video.paused) video.play();
    else video.pause();
    e.preventDefault();
  }
});

document.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act],[data-unit],[data-sport],[data-metres],[data-shot],[data-real]');
  if (!el) return;
  if (el.dataset.real) {
    const c = REAL.find((r) => r.id === el.dataset.real);
    if (c) openReal(c);
    return;
  }
  if (el.dataset.unit) {
    S.unit = el.dataset.unit as Unit;
    localStorage.setItem('clocked.unit', S.unit);
    renderAll();
    return;
  }
  if (el.dataset.sport) {
    if (el.dataset.sport === S.sport && el.dataset.sport === 'other') return;
    S.sport = el.dataset.sport;
    localStorage.setItem('clocked.sport', S.sport);
    renderSide();
    if (S.sport === 'other') ($('customCm') as HTMLInputElement | null)?.focus();
    scheduleDraw();
    return;
  }
  if (el.dataset.metres) {
    S.mark.metres = Number(el.dataset.metres);
    S.mark.label = el.dataset.label ?? '';
    if (!S.mark.b) S.tool = 'mark';
    renderAll();
    return;
  }
  if (el.dataset.shot) {
    selectShot(Number(el.dataset.shot));
    return;
  }
  switch (el.dataset.act) {
    case 'choose':
      $<HTMLInputElement>('file').click();
      break;
    case 'sample': {
      try {
        const res = await fetch('./sample.mp4');
        if (!res.ok) throw new Error('missing');
        const blob = await res.blob();
        openFile(new File([blob], 'drawn-test-clip.mp4', { type: 'video/mp4' }));
      } catch {
        S.error = "couldn't load the test clip";
        renderAll();
      }
      break;
    }
    case 'prev':
      step(-1);
      break;
    case 'next':
      step(1);
      break;
    case 'play':
      if (video.paused) video.play();
      else video.pause();
      break;
    case 'rate':
      S.rate = S.rate === 1 ? 0.5 : S.rate === 0.5 ? 0.25 : 1;
      video.playbackRate = S.rate;
      $('rateBtn').innerHTML = `${S.rate === 1 ? '1' : S.rate === 0.5 ? '½' : '¼'}×<span class="wide"> speed</span>`;
      break;
    case 'fix':
      S.tool = S.tool === 'fix' ? 'ball' : 'fix';
      if (S.tool === 'fix') video.pause();
      setHint('');
      renderAll();
      break;
    case 'markTool':
      S.tool = S.tool === 'mark' ? 'ball' : 'mark';
      setHint('');
      renderAll();
      break;
    case 'clearMark':
      S.mark = { a: null, b: null, metres: null, label: '', time: 0 };
      S.tool = 'ball';
      renderAll();
      break;
    case 'measure':
      measure();
      break;
    case 'rescale':
      S.phase = 'scale';
      S.tool = 'ball';
      if (S.pick) {
        video.currentTime = S.pick.time;
      }
      renderAll();
      break;
    case 'csv': {
      const sc = scene();
      if (sc) download(new Blob([speedsCsv(sc, S.unit)], { type: 'text/csv' }), `${baseName()}-speeds.csv`);
      break;
    }
    case 'save': {
      const sc = scene();
      if (!sc || !S.clip || S.saving >= 0) break;
      S.saving = 0;
      renderSide();
      try {
        let last = 0;
        const { blob, ext } = await renderVideo(S.clip, sc, S.procW, S.procH, (f) => {
          S.saving = f;
          if (performance.now() - last > 150) {
            last = performance.now();
            renderSide();
          }
        });
        download(blob, `${baseName()}-clocked.${ext}`);
      } catch (err) {
        setHint(`couldn't save the video: ${(err as Error).message}`, true);
      }
      S.saving = -1;
      renderSide();
      break;
    }
  }
});

document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === 'metres') {
    const v = parseFloat(t.value);
    S.mark.metres = Number.isFinite(v) && v > 0 ? v : null;
    S.mark.label = '';
    if (S.mark.metres && !S.mark.a) S.tool = 'mark';
    renderHint();
    // keep focus in the box while typing: only redraw the parts that depend on it
    const keep = t.selectionStart;
    renderSide();
    const again = $<HTMLInputElement>('metres');
    again?.focus();
    if (again && keep !== null) again.setSelectionRange(keep, keep);
    scheduleDraw();
  }
  if (t.id === 'customCm') {
    const v = parseFloat(t.value);
    S.customCm = Number.isFinite(v) && v > 0 ? v : 0;
    localStorage.setItem('clocked.cm', String(S.customCm));
    const btn = document.querySelector<HTMLButtonElement>('[data-act="measure"]');
    if (btn) {
      btn.disabled = !(S.pick && S.customCm > 0);
      btn.textContent = !S.pick ? 'tap the ball first' : !S.customCm ? 'type the ball size' : 'measure';
    }
    scheduleDraw();
  }
});

function baseName() {
  return (S.name || 'clip').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-');
}

$('newClip').addEventListener('click', () => {
  reset();
  renderAll();
});

$<HTMLInputElement>('file').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) openFile(f);
  (e.target as HTMLInputElement).value = '';
});

// drop anywhere on the page
const drop = $('drop');
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) drop.classList.remove('over');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const f = e.dataTransfer?.files?.[0];
  if (f) openFile(f);
});

new ResizeObserver(() => scheduleDraw()).observe(stage);
window.addEventListener('resize', () => scheduleDraw());
video.addEventListener('timeupdate', () => {
  if (S.phase !== 'result' && video.paused) syncFrameFromVideo();
});

// the stage coordinates of a point, for tests and debugging
(window as unknown as { clocked: unknown }).clocked = {
  state: S,
  toStage: (i: number, x: number, y: number) => (S.read ? apply(S.read.frames[i].H, x, y) : null),
};

document.fonts?.ready.then(() => scheduleDraw());
renderReal();
renderAll();
// bench.html links here with ?clip=<id> to open one of the real clips
const wanted = new URLSearchParams(location.search).get('clip');
if (wanted) {
  const c = REAL.find((r) => r.id === wanted);
  if (c) openReal(c);
}
