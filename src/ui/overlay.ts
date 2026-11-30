// What gets drawn on top of the video: the ball's path stamped once per frame
// (wider gaps mean faster), a ring on the ball, speed tags where it set off
// and where it ended up, and the scale marks. The same code draws onto the
// page and onto each frame of the saved video.

import type { Snap } from '../core/ball';
import { apply, invert } from '../core/camera';
import type { CameraRead, MarkIn, Solved } from '../core/analysis';
import type { Flight } from '../core/speed';
import { fmtSpeed, Unit, unitOf } from '../core/sports';

export const C = {
  accent: '#ff4a1f',
  cream: '#f2ede4',
  muted: '#8d8a83',
  good: '#3ec46d',
  rough: '#f2a516',
  ink: 'rgba(12,12,11,0.86)',
};

export const FONT_DISPLAY = '"Barlow Condensed", "Arial Narrow", sans-serif';
export const FONT_MONO = '"JetBrains Mono", ui-monospace, Menlo, monospace';

/** css px = o + k · frame px */
export interface View {
  ox: number;
  oy: number;
  k: number;
  w: number;
  h: number;
}

export interface ResultScene {
  read: CameraRead;
  solved: Solved;
  unit: Unit;
  launch: string;
  mark: MarkIn | null;
  /** the shot picked in the list, drawn when the frame isn't inside another */
  selected: Flight | null;
}

const px = (v: View, x: number, y: number): [number, number] => [v.ox + v.k * x, v.oy + v.k * y];

/** Stage coordinates of frame `from` to frame px of frame `to`. */
function moveTo(read: CameraRead, to: number, X: number, Y: number): [number, number] {
  return apply(invert(read.frames[to].H), X, Y);
}

/**
 * The shot to show at frame i: the one it's in, else the last one before it
 * in the same camera stretch, else the next one coming (drawn all hollow).
 */
export function shotAt(scene: ResultScene, i: number): Flight | null {
  const { shots } = scene.solved.speeds;
  const seg = scene.read.frames[i]?.seg;
  const inside = shots.find((s) => s.start <= i && i <= s.end);
  if (inside) return inside;
  let best: Flight | null = null;
  for (const s of shots) if (s.seg === seg && s.end < i) best = s;
  if (best) return best;
  return shots.find((s) => s.seg === seg && s.start > i) ?? null;
}

export function drawResult(ctx: CanvasRenderingContext2D, v: View, i: number, scene: ResultScene) {
  const { read, solved, unit } = scene;
  const f = read.frames[i];
  if (!f) return;
  const unitLabel = unitOf(unit).label.toUpperCase();
  if (scene.mark && read.frames[scene.mark.frame]?.seg === f.seg) drawMark(ctx, v, read, i, scene.mark, 0.55, v.w >= 640);
  const shot = shotAt(scene, i);
  const ballNow = solved.ball[i];
  const dotR = Math.max(3, Math.min(6.5, v.k * (ballNow?.d ?? 8) * 0.32));
  if (shot) {
    const pts = shot.points
      .map((p) => {
        const b = solved.ball[p.frame];
        if (!b) return null;
        const [x, y] = moveTo(read, i, b.X, b.Y);
        return { frame: p.frame, x, y, v: p.v };
      })
      .filter((p): p is NonNullable<typeof p> => p !== null);
    ctx.save();
    for (const p of pts) {
      const [x, y] = px(v, p.x, p.y);
      ctx.beginPath();
      ctx.arc(x, y, dotR, 0, Math.PI * 2);
      if (p.frame <= i) {
        ctx.fillStyle = C.accent;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.stroke();
      } else {
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = 'rgba(242,237,228,0.85)';
        ctx.stroke();
      }
    }
    ctx.restore();
    if (pts.length >= 2) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      const dirx = pts[1].x - first.x;
      const diry = pts[1].y - first.y;
      const n = Math.hypot(dirx, diry) || 1;
      const topFirst = shot.top.frame === shot.first.frame;
      const [fx, fy] = px(v, first.x, first.y);
      const label = (topFirst ? 'top · ' : '') + scene.launch;
      tag(ctx, v, fx - (dirx / n) * 22, fy - (diry / n) * 22 + 18, label, fmtSpeed(shot.first.v, unit), unitLabel, dirx >= 0 ? 'right' : 'left');
      if (!topFirst) {
        const tp = pts.find((p) => p.frame === shot.top.frame);
        if (tp) {
          const [tx, ty] = px(v, tp.x, tp.y);
          tag(ctx, v, tx, ty + 22, 'top', fmtSpeed(shot.top.v, unit), unitLabel, 'left');
        }
      }
      const [lx, ly] = px(v, last.x, last.y);
      tag(ctx, v, lx + 10, ly - 18, 'at the end', fmtSpeed(shot.last.v, unit), unitLabel, 'left', true);
      const now = solved.speeds.now[i];
      if (now && i > shot.start && i < shot.end && ballNow) {
        const [bx, by] = px(v, ballNow.x, ballNow.y);
        tag(ctx, v, bx - 8, by + 26, 'now', fmtSpeed(now.v, unit), unitLabel, 'right');
      }
    }
  }
  if (ballNow) ring(ctx, v, ballNow.x, ballNow.y, ballNow.d, ballNow.seen);
}

export function ring(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, d: number, seen: boolean) {
  const [cx, cy] = px(v, x, y);
  const r = Math.max(11, (v.k * d) / 2 + 8);
  ctx.save();
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 2;
  if (!seen) ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    ctx.moveTo(cx + dx * (r - 4), cy + dy * (r - 4));
    ctx.lineTo(cx + dx * (r + 7), cy + dy * (r + 7));
  }
  ctx.stroke();
  ctx.restore();
}

/** A speed tag: a small label over a big number, on a dark card with an orange edge. */
export function tag(
  ctx: CanvasRenderingContext2D,
  v: View,
  x: number,
  y: number,
  label: string,
  value: string,
  unit: string,
  align: 'left' | 'right',
  above = false,
) {
  ctx.save();
  // smaller on a phone-sized picture
  const small = v.w < 640;
  const big = small ? 19 : 26;
  const fine = small ? 8.5 : 10;
  ctx.font = `700 ${big}px ${FONT_DISPLAY}`;
  const vw = ctx.measureText(value).width;
  ctx.font = `500 ${fine}px ${FONT_MONO}`;
  const uw = ctx.measureText(unit).width;
  const lw = ctx.measureText(label.toUpperCase()).width;
  const w = Math.max(vw + uw + (small ? 20 : 26), small ? 48 : 64);
  const h = small ? 27 : 36;
  let left = align === 'right' ? x - w : x;
  let top = above ? y - h : y;
  left = Math.max(v.ox + 4, Math.min(v.ox + v.w - w - 4, left));
  // clear of the badges along the top and the controls along the bottom
  top = Math.max(v.oy + (small ? 40 : 18), Math.min(v.oy + v.h - h - (small ? 46 : 62), top));
  // label sits above the card
  ctx.fillStyle = 'rgba(242,237,228,0.82)';
  ctx.font = `500 ${fine}px ${FONT_MONO}`;
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 4;
  ctx.fillText(label.toUpperCase(), left + (align === 'right' ? w - lw : 0), top - 6);
  ctx.shadowBlur = 0;
  ctx.fillStyle = C.ink;
  roundRect(ctx, left, top, w, h, 5);
  ctx.fill();
  ctx.fillStyle = C.accent;
  ctx.fillRect(left, top, 3, h);
  ctx.fillStyle = C.cream;
  ctx.font = `700 ${big}px ${FONT_DISPLAY}`;
  ctx.fillText(value, left + (small ? 9 : 12), top + (small ? 21 : 28));
  ctx.font = `500 ${fine}px ${FONT_MONO}`;
  ctx.fillStyle = 'rgba(242,237,228,0.75)';
  ctx.fillText(unit, left + (small ? 12 : 16) + vw, top + (small ? 20 : 27));
  ctx.restore();
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, strong = false) {
  ctx.save();
  ctx.font = `500 ${strong ? 15 : 12}px ${FONT_MONO}`;
  const w = ctx.measureText(text).width + 22;
  const h = strong ? 30 : 24;
  ctx.fillStyle = C.ink;
  roundRect(ctx, x - w / 2, y - h / 2, w, h, h / 2);
  ctx.fill();
  if (strong) {
    ctx.strokeStyle = C.accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.fillStyle = C.cream;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 1);
  ctx.restore();
}

/** The two dots of a marked distance, moved along with the camera to frame i. */
export function drawMark(
  ctx: CanvasRenderingContext2D,
  v: View,
  read: CameraRead | null,
  i: number,
  mark: Partial<MarkIn> & { frame: number },
  alpha = 1,
  label = true,
) {
  const pts: Array<[number, number]> = [];
  for (const p of [mark.a, mark.b]) {
    if (!p) continue;
    let q: [number, number] = p;
    if (read && read.frames[mark.frame] && read.frames[i] && read.frames[i].seg === read.frames[mark.frame].seg) {
      const s = apply(read.frames[mark.frame].H, p[0], p[1]);
      q = moveTo(read, i, s[0], s[1]);
    }
    pts.push(px(v, q[0], q[1]));
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  if (pts.length === 2) {
    ctx.strokeStyle = C.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    ctx.lineTo(pts[1][0], pts[1][1]);
    ctx.stroke();
  }
  for (const [x, y] of pts) {
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.strokeStyle = C.accent;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = C.cream;
    ctx.fill();
  }
  if (pts.length === 2 && label) {
    const mx = (pts[0][0] + pts[1][0]) / 2;
    const my = (pts[0][1] + pts[1][1]) / 2;
    pill(ctx, mx, my - 34, mark.metres ? `${mark.metres} m` : '? m', true);
  }
  ctx.restore();
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlap(a: Rect, b: Rect) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** The picked ball: a ring, and a magnifier showing what it measured, placed where it covers least. */
export function drawPick(ctx: CanvasRenderingContext2D, v: View, snap: Snap, frame: CanvasImageSource, cm: number, avoid: Rect[] = []) {
  const [bx, by] = px(v, snap.x, snap.y);
  const dCss = snap.d * v.k;
  const R = Math.min(78, v.h * 0.16);
  const zoom = Math.max(2, Math.min(14, (R * 0.55) / snap.d));
  // the frame's badges along the top and the controls along the bottom stay clear
  const keepOut: Rect[] = [
    { x: v.ox, y: v.oy, w: v.w, h: 62 },
    { x: v.ox, y: v.oy + v.h - 66, w: v.w, h: 66 },
    ...avoid,
  ];
  let lx = bx;
  let ly = by;
  let best = Infinity;
  for (const deg of [-135, -45, 180, 0, 135, 45, -90, 90]) {
    const a = (deg * Math.PI) / 180;
    const cx = bx + Math.cos(a) * R * 2.4;
    const cy = by + Math.sin(a) * R * 2.2;
    const box: Rect = { x: cx - R, y: cy - R, w: 2 * R, h: 2 * R + 34 };
    const out =
      Math.max(0, v.ox - box.x) + Math.max(0, box.x + box.w - v.ox - v.w) + Math.max(0, v.oy - box.y) + Math.max(0, box.y + box.h - v.oy - v.h);
    const cost = out * 400 + keepOut.reduce((sum, r) => sum + overlap(box, r), 0);
    if (cost < best - 1) {
      best = cost;
      lx = cx;
      ly = cy;
    }
  }
  lx = Math.max(v.ox + R + 4, Math.min(v.ox + v.w - R - 4, lx));
  ly = Math.max(v.oy + R + 4, Math.min(v.oy + v.h - R - 38, ly));
  ctx.save();
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  const ang = Math.atan2(by - ly, bx - lx);
  ctx.moveTo(lx + Math.cos(ang) * R, ly + Math.sin(ang) * R);
  ctx.lineTo(bx - Math.cos(ang) * (dCss / 2 + 6), by - Math.sin(ang) * (dCss / 2 + 6));
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(bx, by, Math.max(6, dCss / 2 + 4), 0, Math.PI * 2);
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.arc(lx, ly, R, 0, Math.PI * 2);
  ctx.clip();
  ctx.imageSmoothingEnabled = zoom < 4;
  const sw = (2 * R) / zoom;
  ctx.drawImage(frame, snap.x - sw / 2, snap.y - sw / 2, sw, sw, lx - R, ly - R, 2 * R, 2 * R);
  ctx.restore();
  ctx.lineWidth = 3;
  ctx.strokeStyle = C.accent;
  ctx.beginPath();
  ctx.arc(lx, ly, R, 0, Math.PI * 2);
  ctx.stroke();
  // the measured size, drawn as a circle and a ruler under it
  const rd = (snap.d * zoom) / 2;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(lx, ly, rd, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = C.cream;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  const ry = ly + rd + 10;
  ctx.moveTo(lx - rd, ry);
  ctx.lineTo(lx + rd, ry);
  ctx.moveTo(lx - rd, ry - 4);
  ctx.lineTo(lx - rd, ry + 4);
  ctx.moveTo(lx + rd, ry - 4);
  ctx.lineTo(lx + rd, ry + 4);
  ctx.stroke();
  ctx.restore();
  pill(ctx, lx, ly + R + 20, `${snap.d.toFixed(1)} px wide = ${cm ? `${cm} cm` : '? cm'}`);
}
