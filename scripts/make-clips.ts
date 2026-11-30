// Encode the drawn test clip as a real video: public/sample.mp4 (the "try a
// drawn test clip" button, and the browser test's input). Needs ffmpeg.
import { spawn } from 'node:child_process';
import { DEFAULTS, frameCount, renderFrame } from '../test/synth';

const o = DEFAULTS;
const out = process.argv[2] ?? 'public/sample.mp4';
const ff = spawn(
  'ffmpeg',
  ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${o.width}x${o.height}`, '-r', String(o.fps), '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-g', '100', '-movflags', '+faststart', out],
  { stdio: ['pipe', 'inherit', 'inherit'] },
);
for (let i = 0; i < frameCount(o); i++) {
  const ok = ff.stdin.write(Buffer.from(renderFrame(i, o).buffer));
  if (!ok) await new Promise((r) => ff.stdin.once('drain', r));
}
ff.stdin.end();
await new Promise((r) => ff.on('close', r));
console.log('wrote', out);
