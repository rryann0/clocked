// Frames of a video file in node, decoded by ffmpeg and streamed (a clip's
// full frames don't all fit in memory at once).
import { execFileSync, spawn } from 'node:child_process';
import type { FrameSource } from '../../src/core/bench';
import type { Rgba } from '../../src/core/image';

export interface FileInfo {
  width: number;
  height: number;
  fps: number;
}

export function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function probe(file: string): FileInfo {
  let text = '';
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-i', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    text = String((e as { stderr?: string }).stderr ?? '');
  }
  const m = /Video:.*?(\d{2,5})x(\d{2,5}).*?([\d.]+) fps/.exec(text);
  if (!m) throw new Error(`can't read ${file}`);
  return { width: Number(m[1]), height: Number(m[2]), fps: Number(m[3]) };
}

/** Every frame at w×h, in order. Return false from fn to stop early. */
export async function eachFrame(file: string, w: number, h: number, fps: number, fn: (img: Rgba, t: number, i: number) => void | boolean | Promise<void | boolean>) {
  const ff = spawn('ffmpeg', ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h}:flags=area:in_color_matrix=bt709:in_range=tv`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const size = w * h * 4;
  let buf = Buffer.alloc(size);
  let have = 0;
  let i = 0;
  let stop = false;
  for await (const chunk of ff.stdout as AsyncIterable<Buffer>) {
    let off = 0;
    while (off < chunk.length && !stop) {
      const take = Math.min(size - have, chunk.length - off);
      chunk.copy(buf, have, off, off + take);
      have += take;
      off += take;
      if (have === size) {
        const img: Rgba = { width: w, height: h, data: new Uint8ClampedArray(buf.buffer, buf.byteOffset, size) };
        if ((await fn(img, i / fps, i)) === false) stop = true;
        i++;
        buf = Buffer.alloc(size);
        have = 0;
      }
    }
    if (stop) break;
  }
  ff.kill();
}

export function fileSource(file: string): FrameSource & { fps: number } {
  const info = probe(file);
  const k = Math.min(1, 1920 / info.width);
  const width = Math.round(info.width * k) & ~1;
  const height = Math.round(info.height * k) & ~1;
  return { width, height, fps: info.fps, each: (w, h, fn) => eachFrame(file, w, h, info.fps, fn) };
}
