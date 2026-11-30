# hand-off: where clocked stands

_Second build, 29 nov 2026: real clips, the bench, and the fixes they asked for._

## What's new

- **Real clips, one click away.** Under the drop zone, four real clips from Wikimedia Commons (open licences, credits on the page and in `src/core/clips.ts`). A click loads one, picks its sport, and stops on a frame where the ball is clear, with a hint to tap it.
- **The bench, `bench.html`: "how close it gets".** It runs clocked in the browser on the drawn clip and the four real ones, each with a fixed tap, and shows the hand-worked answer next to what clocked reads, pass or miss, and what's still wrong. About 30 s for all five. Linked from the first page ("how close it gets →").
- **Fixes the real clips asked for:**
  1. Patterned balls are measured whole: the outline is filled, so dark panels count even at the edge (near penalty: 15 px, was 13).
  2. The kick and its blur are followed: a streak takes its size from across the smear, up to 400 blobs a frame are kept (crowds of yellow seats pushed the ball out at 40), and a fast, steady path that runs back into where the ball sat is spliced in even when a look-alike (the white penalty spot) stays behind.
  3. No good read on anything that isn't the ball: a shot must be fast for ≥ 4 frames, under 75 m/s, have a ± under its speed, and need ≥ 8 frames of sizes if it's mostly depth; the path splits at sudden size jumps; anything found by itself after a cut or swing is rough ("tap it here to be sure").
  4. A camera swing is one lost moment, not 13 cuts, on the cards, the badge and the graph.
  - Also: clips that repeat every 6th frame (25 fps saved at 30) are timed by their real frames; an .ogv file gets "chrome can't play .ogv files… make it an mp4 first"; the tap uses the tapped pixel when it stands out (a busy wall used to win); the graph scales to the shots.

## The bench today

In Chrome (the bench page, the version Ryan sees): **4 of 5 pass.**

| clip | answer (by hand) | clocked reads | result |
| --- | --- | --- | --- |
| drawn test clip | 43 / 113 / 92 km/h (drawn in) | 42 good / 115 good / ≈96 rough | pass |
| penalty, beside the goal (50 fps) | 108 ± 15: spot to far corner, 11.7–13.6 m in 0.45 s | ≈124 ± 46, rough | pass |
| penalty, high in the stands (4 px ball) | 95 ± 15: 11.4 m in 0.45 s | ≈82 ± 27, rough, 4 frames | pass |
| free kick, phone (19 fps) | 100 ± 30: about 30 m to the box in 1 s | ≈104 ± 39, rough | pass |
| jump shot (25 fps saved as 30) | 26 ± 5: rise timed by hand, ball 30 px = 24 cm | ≈18 ± 9, rough | miss |

The first run (before this build) passed 1 of 5 and called a player's leg "53 km/h, good read". No real clip is now called a good read on something else; every real reading is "rough", honestly.

In node (`npx tsx scripts/bench.ts`, ffmpeg decode): 3 of 5. The free kick reads ≈184 there instead of ≈104 and the jump shot finds no shot. The decoders and the pass-1 scaling differ slightly, and the free kick (6 frames of flight under a whipping phone) swings with tiny changes. `test/real.test.ts` checks only what holds in both: no wrong good reads, the near penalty's size, swing and pass, the far penalty's pass, and at least 2 of 4.

## Checks

`npm run check`: 27 unit tests (6 files; the real-clip ones skip without ffmpeg), the build (two pages), and 6 Chrome tests (the drawn clip, the mark, a broken file, a real clip from one click to a reading inside its answer, the bench page to "pass today" with ≥ 3 passes, and the .ogv message). Pictures: `built-real-clips.png`, `built-bench.png`, `built-penalty.png` in the idea folder; `npx playwright test -c playwright.pictures.config.ts e2e/tools/real-pictures.spec.ts` retakes them.

## Still wrong

- **Near penalty**: the ball smears into a 40 px streak and its centre jitters, so it's rough with a wide ± (±46), and it reads high (124 against 108). A streak-aware position (its middle along the smear, fitted across frames) would tighten it.
- **Far penalty**: after 4 frames the 4 px ball merges with the white line of the 6-yard box and is lost. The reading rests on 4 frames.
- **Free kick**: about 6 frames of flight before the phone swings away; the reading moves with small changes. The hand answer is rough too: the kick spot and the header are only placed roughly.
- **Jump shot**: the dull orange ball on a grey wall painted with dark figures; colour alone confuses them, so it's found in only some frames and reads low. A tap while the ball is in flight works (frame 32); taps on the rising ball over the figures don't snap. Needs a shape cue (roundness, edges) besides colour, or a ball model.
- Hand answers are good to about ±15% (the free kick ±30%); no open clip comes with radar speeds.
- Everything from the first hand-off still holds: depth needs the lens (rough ± on toward/away shots), slow-mo isn't handled, very long 4K clips scan on the main page.

## Next

1. Streak-aware positions and sizes (fit the smear's ends, not just its middle) to tighten fast shots.
2. A shape cue for dull or low-contrast balls (the jump shot), so colour isn't the only signal.
3. More real clips with better-known answers (a side-on penalty with the goal line in view; a radar-gun clip if one turns up under an open licence). Ryan's own clips can be added to `clips.ts` any time.
4. Slow-mo factor, optional auto-pick, a worker for long clips (from the first hand-off).
5. Publish: push to GitHub and turn on Pages.

## Working on it

See `CLAUDE.md` for the code map and commands. On this Mac run Node natively: `arch -arm64 env PATH=$HOME/.nvm/versions/node/v25.1.0/bin:$PATH npm run check`. To tune: change the core, run `scripts/bench.ts` (fast, node), then the bench page in Chrome; keep the drawn clip's numbers.
