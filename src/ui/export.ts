// Saving: the marked-up video (every frame redrawn with its path and tags,
// encoded in the browser) and the speeds as a spreadsheet.

import { BufferTarget, CanvasSource, canEncodeVideo, Mp4OutputFormat, Output, QUALITY_HIGH, WebMOutputFormat } from 'mediabunny';
import type { Clip } from '../media/clip';
import { fmtPlusMinus, fmtSpeed, Unit, unitOf } from '../core/sports';
import { drawResult, ResultScene, View } from './overlay';

export async function renderVideo(
  clip: Clip,
  scene: ResultScene,
  procW: number,
  procH: number,
  onProgress: (f: number) => void,
): Promise<{ blob: Blob; ext: string }> {
  const outW = Math.min(1280, procW) & ~1;
  const outH = Math.round((procH * outW) / procW) & ~1;
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d')!;
  const avc = await canEncodeVideo('avc', { width: outW, height: outH });
  const output = new Output({ format: avc ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec: avc ? 'avc' : 'vp9', bitrate: QUALITY_HIGH });
  output.addVideoTrack(source, { frameRate: Math.round(clip.info.fps) || 30 });
  await output.start();
  const view: View = { ox: 0, oy: 0, k: outW / procW, w: outW, h: outH };
  const times = scene.read.frames.map((f) => f.t);
  const t0 = times[0] ?? 0;
  const n = times.length;
  await clip.each(outW, outH, async (img, t, i) => {
    ctx.putImageData(img, 0, 0);
    if (i < n) drawResult(ctx, view, i, scene);
    const next = times[i + 1] ?? t + 1 / (clip.info.fps || 30);
    await source.add(t - t0, Math.max(1e-3, next - t));
    onProgress((i + 1) / n);
  });
  await output.finalize();
  const buf = (output.target as BufferTarget).buffer!;
  return { blob: new Blob([buf], { type: avc ? 'video/mp4' : 'video/webm' }), ext: avc ? 'mp4' : 'webm' };
}

export function speedsCsv(scene: ResultScene, unit: Unit): string {
  const u = unitOf(unit).label.replace('/', 'p');
  const rows = [`frame,time_s,ball_x_px,ball_y_px,ball_seen,speed_${u},plus_minus_${u},shot,read`];
  const { ball, speeds } = scene.solved;
  scene.read.frames.forEach((f, i) => {
    const b = ball[i];
    const now = speeds.now[i];
    const shot = speeds.shots.find((s) => s.start <= i && i <= s.end);
    rows.push(
      [
        i + 1,
        f.t.toFixed(4),
        b ? b.x.toFixed(1) : '',
        b ? b.y.toFixed(1) : '',
        b?.seen ? 'yes' : 'no',
        now ? fmtSpeed(now.v, unit) : '',
        now ? fmtPlusMinus(shot ? shot.plusMinus : 2 * now.sd, unit) : '',
        shot ? shot.n : '',
        shot ? shot.verdict : '',
      ].join(','),
    );
  });
  return rows.join('\n') + '\n';
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
