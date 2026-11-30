// The real clips from Wikimedia Commons, decoded by ffmpeg (skipped without it).
// The bench page runs the same check in Chrome; decoders differ a little, so
// this asks for what must hold either way.
import { describe, expect, it } from 'vitest';
import { grade, runClip } from '../src/core/bench';
import { REAL } from '../src/core/clips';
import { sportById } from '../src/core/sports';
import { fileSource, hasFfmpeg } from '../scripts/lib/decode';

describe.skipIf(!hasFfmpeg())('real clips', () => {
  const results = REAL.map((clip) => ({
    clip,
    run: (async () => {
      const res = await runClip(fileSource(`public/${clip.file}`), { tap: clip.tap, ballMetres: sportById(clip.sport).cm / 100, mark: null });
      return { res, g: grade(clip, res.solved) };
    })(),
  }));

  for (const { clip, run } of results) {
    it(`${clip.id}: never a good read on something that isn't the ball`, async () => {
      const { g } = await run;
      expect(g.wrongGood.length).toBe(0);
    });
  }

  it('near penalty: the ball read at its full size, one camera swing, and the shot inside the answer', async () => {
    const { res, g } = await results[0].run;
    expect(res.snap!.d).toBeGreaterThan(14);
    expect(res.read.boundaries.length).toBe(1);
    expect(g.pass).toBe(true);
  });

  it('far penalty: the 4 px ball followed off the spot', async () => {
    const { g } = await results[1].run;
    expect(g.pass).toBe(true);
  });

  it('at least two of the four pass in node', async () => {
    const all = await Promise.all(results.map((r) => r.run));
    expect(all.filter((r) => r.g.pass).length).toBeGreaterThanOrEqual(2);
  });
});
