// The speed graph that is also the timeline: drag along it to move through
// the clip. Shots are numbered, camera cuts and stretches where the ball is
// lost are marked, and rough reads are drawn hatched with their wide range.

import type { CameraRead, Solved } from '../core/analysis';
import type { Flight } from '../core/speed';
import { fmtPlusMinus, fmtSpeed, fmtTime, Unit, unitOf } from '../core/sports';
import { C, FONT_DISPLAY, FONT_MONO, roundRect } from './overlay';

export interface GraphInput {
  duration: number;
  times: number[];
  read: CameraRead | null;
  solved: Solved | null;
  unit: Unit;
  selected: number;
  frame: number;
  /** current time when frames aren't known yet */
  time: number;
}

export interface GraphLayout {
  x0: number;
  x1: number;
  toX: (t: number) => number;
  toT: (x: number) => number;
  markers: Array<{ x: number; y: number; n: number }>;
}

const PAD = { l: 44, r: 14, t: 38, b: 28 };

function niceStep(max: number, unit: Unit) {
  const steps = unit === 'ms' ? [2, 5, 10, 20] : unit === 'mph' ? [5, 10, 25, 50] : [10, 20, 50, 100];
  for (const s of steps) if (max / s <= 3.2) return s;
  return steps[steps.length - 1];
}

let hatch: CanvasPattern | null = null;
function hatchPattern(ctx: CanvasRenderingContext2D) {
  if (hatch) return hatch;
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 8;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(242,165,22,0.55)';
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(-2, 10);
  g.lineTo(10, -2);
  g.moveTo(6, 10);
  g.lineTo(10, 6);
  g.moveTo(-2, 2);
  g.lineTo(2, -2);
  g.stroke();
  hatch = ctx.createPattern(c, 'repeat');
  return hatch;
}

export function drawGraph(canvas: HTMLCanvasElement, g: GraphInput): GraphLayout {
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const x0 = PAD.l;
  const x1 = W - PAD.r;
  const yBase = H - PAD.b;
  const yTop = PAD.t;
  const dur = Math.max(g.duration, 0.01);
  const toX = (t: number) => x0 + ((x1 - x0) * Math.max(0, Math.min(dur, t))) / dur;
  const toT = (x: number) => ((x - x0) / (x1 - x0)) * dur;
  const factor = unitOf(g.unit).factor;
  const flights = g.solved?.speeds.flights ?? [];
  const shots = g.solved?.speeds.shots ?? [];
  // scaled to the shots: wobbles that aren't shots (a path jumping while the camera swings) mustn't flatten them
  const shotMax = Math.max(0, ...flights.filter((f) => f.shot).map((f) => (f.top.v + f.plusMinus) * factor));
  const maxV = Math.max(1, shotMax || Math.max(...flights.map((f) => f.top.v * factor), 0));
  const step = niceStep(maxV, g.unit);
  const yMax = Math.max(step, Math.ceil(maxV / step) * step);
  // anything faster than the scale is held at the top rather than drawn off the graph
  const toY = (v: number) => Math.max(yTop - 4, yBase - ((yBase - yTop - 10) * v * factor) / yMax);
  const markers: GraphLayout['markers'] = [];

  // grid and speed labels
  ctx.font = `400 11px ${FONT_MONO}`;
  ctx.textBaseline = 'middle';
  if (g.solved) {
    for (let v = step; v <= yMax; v += step) {
      const y = toY(v / factor);
      ctx.strokeStyle = 'rgba(242,237,228,0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
      ctx.fillStyle = C.muted;
      ctx.textAlign = 'right';
      ctx.fillText(String(v), x0 - 10, y);
    }
  }
  // time labels
  const pxPerSec = (x1 - x0) / dur;
  const tStep = [0.5, 1, 2, 5, 10, 30, 60].find((s) => s * pxPerSec >= 64) ?? 60;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = C.muted;
  for (let t = 0; t <= dur + 1e-6; t += tStep) ctx.fillText(fmtTime(t, tStep < 1), toX(t), yBase + 10);

  // the baseline: dotted where the ball isn't seen
  const seen = (i: number) => !!g.solved?.ball[i]?.seen;
  ctx.lineWidth = 1.5;
  for (let i = 0; i < g.times.length; i++) {
    const a = toX(g.times[i]);
    const b = toX(g.times[i + 1] ?? dur);
    if (g.solved && !seen(i)) {
      ctx.strokeStyle = 'rgba(242,237,228,0.35)';
      ctx.setLineDash([2, 4]);
    } else {
      ctx.strokeStyle = 'rgba(242,237,228,0.16)';
      ctx.setLineDash([]);
    }
    ctx.beginPath();
    ctx.moveTo(a, yBase);
    ctx.lineTo(b, yBase);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  if (!g.times.length) {
    ctx.strokeStyle = 'rgba(242,237,228,0.16)';
    ctx.beginPath();
    ctx.moveTo(x0, yBase);
    ctx.lineTo(x1, yBase);
    ctx.stroke();
  }
  // the longest stretch without the ball gets a label
  if (g.solved) {
    let best: [number, number] | null = null;
    let run = -1;
    for (let i = 0; i <= g.times.length; i++) {
      const lost = i < g.times.length && !seen(i);
      if (lost && run < 0) run = i;
      if (!lost && run >= 0) {
        if (!best || g.times[i - 1] - g.times[run] > g.times[best[1]] - g.times[best[0]]) best = [run, i - 1];
        run = -1;
      }
    }
    if (best && g.times[best[1]] - g.times[best[0]] > 0.5) {
      ctx.font = `500 10px ${FONT_MONO}`;
      ctx.fillStyle = C.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText('BALL NOT SEEN', (toX(g.times[best[0]]) + toX(g.times[best[1]])) / 2, yBase - 6);
    }
  }
  // camera cuts, and swings too fast to follow: one shaded stretch each, not a line per frame
  for (const b of g.read?.boundaries ?? []) {
    const x = toX(b.t);
    if (b.to - b.frame > 1) {
      const x2 = toX(g.times[b.to] ?? b.toT);
      ctx.fillStyle = 'rgba(242,237,228,0.06)';
      ctx.fillRect(x, yTop - 6, Math.max(2, x2 - x), yBase - yTop + 6);
      ctx.font = `500 10px ${FONT_MONO}`;
      ctx.fillStyle = C.muted;
      ctx.textAlign = x2 - x > 110 ? 'left' : 'right';
      ctx.textBaseline = 'top';
      ctx.fillText('CAMERA SWINGING', x2 - x > 110 ? x + 6 : x - 6, yTop - 4);
      continue;
    }
    ctx.strokeStyle = 'rgba(242,237,228,0.45)';
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, yTop - 6);
    ctx.lineTo(x, yBase);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = `500 10px ${FONT_MONO}`;
    ctx.fillStyle = C.muted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(b.kind === 'cut' ? 'CAMERA CUT' : 'CAMERA LOST', x - 6, yTop - 4);
  }

  // flights that aren't shots: quiet grey
  for (const f of flights) {
    if (f.shot) continue;
    ctx.strokeStyle = 'rgba(242,237,228,0.28)';
    ctx.lineWidth = 1.5;
    line(ctx, f, toX, toY);
  }
  // shots
  for (const s of shots) {
    const rough = s.verdict === 'rough';
    const sel = s.n === g.selected;
    const col = rough ? C.rough : sel ? C.accent : C.cream;
    // band: the ± range, hatched when rough
    ctx.beginPath();
    s.points.forEach((p, k) => (k ? ctx.lineTo : ctx.moveTo).call(ctx, toX(p.t), toY(p.v + (rough ? s.plusMinus : 2 * p.sd))));
    for (let k = s.points.length - 1; k >= 0; k--) {
      const p = s.points[k];
      ctx.lineTo(toX(p.t), toY(Math.max(0, p.v - (rough ? s.plusMinus : 2 * p.sd))));
    }
    ctx.closePath();
    if (rough) {
      ctx.fillStyle = hatchPattern(ctx) ?? 'rgba(242,165,22,0.2)';
    } else {
      ctx.fillStyle = sel ? 'rgba(255,74,31,0.18)' : 'rgba(242,237,228,0.10)';
    }
    ctx.fill();
    // the rise at the kick and the fall at the end
    ctx.strokeStyle = col;
    ctx.globalAlpha = sel || rough ? 1 : 0.75;
    ctx.lineWidth = sel ? 2.5 : 2;
    if (rough) ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(toX(s.first.t), yBase);
    ctx.lineTo(toX(s.first.t), toY(s.first.v));
    ctx.moveTo(toX(s.last.t), toY(s.last.v));
    ctx.lineTo(toX(s.last.t) + 3, yBase);
    ctx.stroke();
    ctx.setLineDash([]);
    line(ctx, s, toX, toY);
    ctx.globalAlpha = 1;
    // top point
    const tx = toX(s.top.t);
    const ty = toY(s.top.v);
    if (sel) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(tx, ty, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `700 22px ${FONT_DISPLAY}`;
      ctx.fillStyle = C.cream;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText((rough ? '≈' : '') + fmtSpeed(s.top.v, g.unit), tx - 10, ty);
    }
    // numbered marker over the top
    const my = 16;
    markers.push({ x: tx, y: my, n: s.n });
    ctx.beginPath();
    ctx.arc(tx, my, 10, 0, Math.PI * 2);
    if (sel) {
      ctx.fillStyle = rough ? C.rough : C.accent;
      ctx.fill();
    } else {
      ctx.fillStyle = '#0b0b0a';
      ctx.fill();
      ctx.strokeStyle = 'rgba(242,237,228,0.45)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.fillStyle = sel ? '#0b0b0a' : C.cream;
    ctx.font = `600 11px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(s.n), tx, my + 0.5);
  }

  // the playhead
  const t = g.times[g.frame] ?? g.time;
  const x = toX(t);
  ctx.strokeStyle = C.cream;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, yTop - 8);
  ctx.lineTo(x, yBase);
  ctx.stroke();
  ctx.fillStyle = C.cream;
  roundRect(ctx, x - 5, yTop - 20, 10, 12, 2);
  ctx.fill();
  const now = g.solved?.speeds.now[g.frame];
  if (now) {
    const shot = shots.find((s) => s.start <= g.frame && g.frame <= s.end);
    const y = toY(now.v);
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = C.cream;
    ctx.fill();
    ctx.strokeStyle = '#0b0b0a';
    ctx.lineWidth = 2;
    ctx.stroke();
    const pm = shot ? shot.plusMinus : 2 * now.sd;
    const l1 = `${fmtTime(t, true).padStart(6, '0')}  ·  frame ${g.frame + 1}`;
    const big = fmtSpeed(now.v, g.unit);
    ctx.font = `400 11px ${FONT_MONO}`;
    const w1 = ctx.measureText(l1).width;
    ctx.font = `700 24px ${FONT_DISPLAY}`;
    const wb = ctx.measureText(big).width;
    const l2 = `${unitOf(g.unit).label.toUpperCase()} ± ${fmtPlusMinus(pm, g.unit)}`;
    ctx.font = `400 11px ${FONT_MONO}`;
    const w2 = ctx.measureText(l2).width;
    const bw = Math.max(w1, wb + w2 + 8) + 24;
    const bh = 56;
    let bx = x + 18;
    if (bx + bw > x1) bx = x - 18 - bw;
    const by = Math.min(yBase - bh - 4, Math.max(yTop, y + 10));
    ctx.fillStyle = 'rgba(24,24,23,0.94)';
    roundRect(ctx, bx, by, bw, bh, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(242,237,228,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = C.muted;
    ctx.font = `400 11px ${FONT_MONO}`;
    ctx.fillText(l1, bx + 12, by + 18);
    ctx.fillStyle = C.cream;
    ctx.font = `700 24px ${FONT_DISPLAY}`;
    ctx.fillText(big, bx + 12, by + 45);
    ctx.font = `400 11px ${FONT_MONO}`;
    ctx.fillStyle = 'rgba(242,237,228,0.8)';
    ctx.fillText(l2, bx + 18 + wb, by + 44);
  }
  return { x0, x1, toX, toT, markers };
}

function line(ctx: CanvasRenderingContext2D, f: Flight, toX: (t: number) => number, toY: (v: number) => number) {
  ctx.beginPath();
  f.points.forEach((p, k) => (k ? ctx.lineTo : ctx.moveTo).call(ctx, toX(p.t), toY(p.v)));
  ctx.stroke();
}
