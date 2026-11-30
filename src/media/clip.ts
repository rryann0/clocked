// Reading a clip frame by frame in the browser. Mediabunny unpacks the file
// (mp4, mov, webm, mkv) and the browser's own decoder draws each frame, so
// every frame comes through with its exact time. If that can't decode the
// file, a hidden <video> is stepped through instead (slower, but it plays
// anything the browser plays).

import { ALL_FORMATS, BlobSource, CanvasSink, Input, InputVideoTrack } from 'mediabunny';

export interface ClipInfo {
  name: string;
  width: number;
  height: number;
  duration: number;
  fps: number;
  frames: number;
}

/** return false to stop early */
export type FrameFn = (img: ImageData, t: number, i: number) => void | boolean | Promise<void | boolean>;

function readCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  return { c, ctx };
}

/** Let the page breathe (paint progress, take clicks) during long loops. */
export const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

export abstract class Clip {
  constructor(readonly info: ClipInfo) {}
  /** every frame in order, drawn at w×h */
  abstract each(w: number, h: number, fn: FrameFn, signal?: AbortSignal): Promise<void>;
  dispose() {}

  static async open(file: File): Promise<Clip> {
    try {
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
      const track = await input.getPrimaryVideoTrack();
      if (track && (await track.canDecode())) {
        const duration = await input.computeDuration();
        const stats = await track.computePacketStats();
        return new DecodedClip(
          {
            name: file.name,
            width: track.displayWidth,
            height: track.displayHeight,
            duration,
            fps: stats.averagePacketRate,
            frames: stats.packetCount,
          },
          input,
          track,
        );
      }
      input.dispose();
    } catch {
      // fall through to the <video> way
    }
    return SteppedClip.open(file);
  }
}

class DecodedClip extends Clip {
  constructor(
    info: ClipInfo,
    private input: Input,
    private track: InputVideoTrack,
  ) {
    super(info);
  }

  async each(w: number, h: number, fn: FrameFn, signal?: AbortSignal) {
    const sink = new CanvasSink(this.track, { width: w, height: h, fit: 'fill', poolSize: 2 });
    const { ctx } = readCanvas(w, h);
    let i = 0;
    for await (const wc of sink.canvases()) {
      if (signal?.aborted) break;
      ctx.drawImage(wc.canvas, 0, 0);
      if ((await fn(ctx.getImageData(0, 0, w, h), wc.timestamp, i++)) === false) break;
      if (i % 4 === 0) await breathe();
    }
  }

  dispose() {
    this.input.dispose();
  }
}

/** The fallback: seek a hidden video frame by frame. */
class SteppedClip extends Clip {
  private constructor(
    info: ClipInfo,
    private video: HTMLVideoElement,
    private url: string,
  ) {
    super(info);
  }

  static async open(file: File): Promise<Clip> {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;
    await new Promise<void>((res, rej) => {
      video.onloadeddata = () => res();
      video.onerror = () => rej(new Error("this browser can't play that file"));
    });
    const fps = await measureFps(video);
    const duration = video.duration;
    return new SteppedClip(
      { name: file.name, width: video.videoWidth, height: video.videoHeight, duration, fps, frames: Math.floor(duration * fps) },
      video,
      url,
    );
  }

  async each(w: number, h: number, fn: FrameFn, signal?: AbortSignal) {
    const { ctx } = readCanvas(w, h);
    const v = this.video;
    const n = this.info.frames;
    for (let i = 0; i < n; i++) {
      if (signal?.aborted) break;
      const t = (i + 0.5) / this.info.fps;
      const shown = await seek(v, t);
      ctx.drawImage(v, 0, 0, w, h);
      if ((await fn(ctx.getImageData(0, 0, w, h), shown ?? i / this.info.fps, i)) === false) break;
    }
  }

  dispose() {
    URL.revokeObjectURL(this.url);
  }
}

/** Seek and wait for the frame to be on screen; returns the frame's own time when the browser says. */
export function seek(v: HTMLVideoElement, t: number): Promise<number | null> {
  return new Promise((res) => {
    let done = false;
    const finish = (time: number | null) => {
      if (done) return;
      done = true;
      res(time);
    };
    const anyV = v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, m: { mediaTime: number }) => void) => number };
    const hasRvfc = typeof anyV.requestVideoFrameCallback === 'function';
    if (hasRvfc) anyV.requestVideoFrameCallback!((_n, m) => finish(m.mediaTime));
    v.addEventListener('seeked', () => setTimeout(() => finish(null), hasRvfc ? 250 : 0), { once: true });
    v.currentTime = t;
  });
}

/** Play muted for a moment and count frames. */
async function measureFps(v: HTMLVideoElement): Promise<number> {
  const anyV = v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, m: { mediaTime: number }) => void) => number };
  if (!anyV.requestVideoFrameCallback) return 30;
  const times: number[] = [];
  await new Promise<void>((res) => {
    const tick = (_n: number, m: { mediaTime: number }) => {
      times.push(m.mediaTime);
      if (times.length < 20 && !v.ended) anyV.requestVideoFrameCallback!(tick);
      else res();
    };
    anyV.requestVideoFrameCallback!(tick);
    v.play().catch(() => res());
    setTimeout(res, 2000);
  });
  v.pause();
  const dts = times
    .slice(1)
    .map((t, i) => t - times[i])
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  if (!dts.length) return 30;
  const fps = 1 / dts[dts.length >> 1];
  return Math.round(fps * 100) / 100;
}
