# clocked

Drop in any sports clip and see how fast the ball went: its path stamped on the video once per frame, a speed graph that is also the timeline, and a top speed for each shot with a ± range and a "good read" or "rough" call that says why.

It's a web page that runs entirely in the browser. No account, no server, and the video never leaves the computer. It builds to static files (two pages: `index.html`, the app, and `bench.html`, the check on real clips), so it can be hosted free on GitHub Pages (`.github/workflows/pages.yml` is set up but nothing is pushed anywhere yet).

## The concept

A flat video can't see depth, and tv cameras pan, zoom and cut, so a speed from video is only as good as its scale and its camera. clocked never shows a wrong number with confidence:

- **Scale from the ball itself.** Every ball has a known size (soccer 22 cm, tennis 6.7 cm…). Its size in pixels, read in every frame, says how many metres a pixel is *at the ball*. Tapping two spots you know the distance between (box edge to goal line, 16.5 m) is an optional second scale; when the two agree it sharpens the answer, when they don't it says so.
- **The camera is taken out.** Background spots are followed frame to frame and one pan/zoom/turn is fitted to them, so a panning camera doesn't count as ball speed. Cuts split the clip and each side is measured on its own.
- **Depth is admitted, not hidden.** If the ball grows or shrinks it's moving toward or away from the camera. That part of its speed depends on the lens, which a video doesn't say, so those shots get a number but are marked rough with a wide ±.
- **Every number carries its ±** (about 2 standard deviations): path noise, the scale's precision, depth, and camera motion all go in.

Scope for v1 (from the plan): works on clips you already have (no live camera), no true 3d, no joining two angles, no accounts/history/sharing, no spin or launch angle.

## Steps on the page

empty (drop a clip, the drawn test clip, or one of four **real clips**: one click loads it, picks its sport and stops on a frame where the ball is clear) → **scale** (tap the ball, pick the sport, maybe tap two spots) → **measuring** → **result**. While the user checks the scale, the clip is already being read in the background (camera and cuts), so measure only has to look for the ball. In the result, "fix the ball" + a tap on the video adds an anchor and re-links instantly (no re-scan).

## Code map

`src/core/` has no DOM, so node tests drive it directly.

- `image.ts`: grey/shrink helpers, and `LINEAR`, the brightness curve used to measure how much of a pixel the ball covers (power 1.9, between linear light and stored values; see the comment there, it was tuned so sizes read within ~1% before and after H.264).
- `camera.ts`: pyramidal Lucas–Kanade on corner points, forward-backward check, RANSAC similarity (pan, zoom, turn). `CameraFollower.step()` per frame.
- `ball.ts`: `snapBall()` (the tap: grows a window until the ball fits, reads colour and size; uses the tapped pixel itself when it stands out, so a busy wall doesn't win) and `findBlobs()` (every ball-like blob in a full frame, up to 400: local background from block means, coverage of ball colour, connected regions, size from covered area). `hullFill()` fills a region's outline so a patterned ball's dark panels count, even at its edge. A streak (major > 1.6 × minor) takes its size from across the smear, because real cameras smear brighter than the ball's area.
- `track.ts`: links blobs into a path in **stage coordinates** (the first frame of each stretch between cuts, camera taken out). Beam search with a constant-velocity model, "kick" transitions, and a kick check: after a sudden change, the new path must meet the old one (a kick changes speed, not place). Runs forward and backward from each anchor using direction-aware time. Then `findFlights()` lists every fast, steady path of ball-sized blobs (≥ 4 frames, ≥ 5 m/s, no blob that sits still between frames) and `spliceFlights()` puts one into the path when it runs back into where the ball was and the ball isn't still sitting there (this is what catches a kick when a white spot or a sock is left behind). Splices go away from the tap and never cross one. `linkClip()` also seeds stretches nobody tapped; those points are marked `self`.
- `speed.ts`: splits the path at kicks/bounces/stops and at sudden size jumps, metres from 1/size fitted over each flight (and the mark), local quadratic fits for velocity, depth speed from the size trend with an unknown focal length (`focalRange`: 0.8–2.2 × width, mid 1.2), the ± budget, shots, and `judge()` which writes the good/rough reason. A flight is only a shot if it's fast for ≥ 4 frames, under 75 m/s, its ± is under its speed, and a mostly-depth speed has ≥ 8 frames of sizes. Self-found flights are rough. `headlineShot()` picks the shot shown first.
- `analysis.ts`: the passes. `CameraReader` (pass 1, frames at ≤ 640 wide; breaks close together merge into one `lost` boundary with a `to`, so a whipped phone is one swing, not 13 cuts; repeated frames are marked), `scanFrame` (pass 2, full frames capped at 1920 wide), `solve()` (link + speeds, instant; repeated frames get no blobs and `captureTimes()` spreads the fresh ones evenly, for 25 fps clips saved at 30).
- `bench.ts`: `runClip()` (both passes and the solve from a fixed tap, on any `FrameSource`) and `grade()` (pass = inside clocked's ± plus the answer's, within 30% of the answer, and no good read outside the clip's `moving` frames). `anchoredPick()` is shared with the page.
- `clips.ts`: the bench clips: the drawn one and four real ones (file, tap, sport, hand-worked answers with how, `moving` frames, credit, what's still wrong).
- `sports.ts`: ball sizes, known distances per sport, units, number formatting.

`src/media/clip.ts` reads frames with mediabunny (WebCodecs decode, exact timestamps, mp4/mov/webm/mkv) and falls back to stepping a hidden `<video>`. `src/ui/overlay.ts` draws on the video (also used for every frame of the saved video), `src/ui/graph.ts` is the speed graph/timeline, `src/ui/export.ts` saves the marked-up video and the csv. `src/main.ts` is the page: state `S`, rendering by template strings, delegated clicks; `?clip=<id>` opens a real clip. `window.clocked.state` is exposed for tests. `src/bench.ts` is the bench page: it runs every clip in `clips.ts` through `runClip` in the browser, one after another (about 30 s for all five), and shows answer, reading, pass/miss and what's still wrong; `window.bench.rows` for tests.

## Commands

```sh
npm install
npm run dev        # the page at localhost:5173
npm test           # vitest: camera, ball sizing, speed math, the whole drawn clip, the real-footage fixes, and the real clips (needs ffmpeg, else skipped)
npm run build      # type-check + static build into dist/
npm run e2e        # playwright in real Chrome against the built page (build first)
npm run check      # all three
npm run clips      # re-encode public/sample.mp4 from test/synth.ts (needs ffmpeg)
npx playwright test -c playwright.pictures.config.ts   # pictures of the real page into pictures/ (PICTURES=dir to change)
npx tsx scripts/debug-synth.ts [--mark] [--frames]     # print what the analysis finds on the drawn clip
npx tsx scripts/debug-mp4.ts <pick frame>              # same on the encoded sample (compression changes things)
npx tsx scripts/bench.ts [clip-id] [--path]            # the bench in node (ffmpeg decode): every clip, pass/miss, flights, the path
npx tsx scripts/look.ts <file> snap|blobs <frame> <x> <y> [a b x0 y0 x1 y1]   # snap at a tap; list blobs per frame in a box
npx tsx scripts/flights.ts <clip-id> a-b                # the fast steady paths the tracker can see (AT=x,y for blobs near a spot)
```

**This Mac's shell runs Node under Rosetta** (`uname -m` says x86_64; `/usr/local/bin/node` is 22.11). That Node is ~10× slower here and too old for Vite 8 (needs ≥ 22.12). `node_modules` was installed with native arm64 Node 25 from nvm. Run things with `arch -arm64 env PATH=$HOME/.nvm/versions/node/v25.1.0/bin:$PATH npm run check`. If esbuild/rolldown complain about the wrong platform, reinstall with the same Node you run with.

## The test clip

`test/synth.ts` draws a pitch with known answers: a 43.2 km/h pass, a 113 km/h shot with drag (arriving ~93 km/h) and the camera panning after it, a cut, then a 92 km/h shot coming at the camera (should be "rough"). White socks and pitch lines are there on purpose as look-alikes. `public/sample.mp4` is it encoded with x264 (also the "try a drawn test clip" button). On the encoded clip the page reads 42 / 114 / ≈95 km/h.

## The real clips

Four short clips from Wikimedia Commons in `public/real/` (720p H.264, BT.709-tagged, no sound, 1 to 4 MB, credits in `clips.ts` and on both pages): a penalty filmed beside the goal (Gaillac, cc by-sa 4.0), a penalty from high in the stands with a 4 px ball (Visem, cc by-sa 4.0), a free kick on a phone that swings away (Interfase, public domain), and a jump shot on a tripod whose clip repeats every 6th frame (Erčulj & Štrumbelj, PLOS ONE, cc by 4.0). The originals are .ogv/.webm; Chrome can't play .ogv (the page says so plainly). No radar speeds exist for them: each answer is worked out by hand (comments in `clips.ts`) and is good to about ±15%, the free kick only roughly.

Node (ffmpeg) and Chrome decode a little differently (pass 1 is scaled differently too), so readings move a few %; the free kick, followed for only ~6 frames under a whipping camera, can move a lot. The bench page in Chrome is what Ryan sees; `test/real.test.ts` asks only for what must hold in both.

## Conventions

- Copy on the page is plain, short and lowercase ("good read", "rough", "tap the ball"). No jargon.
- No UI framework; the core stays DOM-free and covered by node tests. Any change to tracking or speed math should keep `npm test` and the e2e numbers green.
- Never fake certainty: if a new situation can make a number unreliable, add a reason in `judge()` and widen the ±.
- Tuning for real footage: check it on the bench (`scripts/bench.ts`, then the bench page) and keep the drawn clip's numbers. Don't tune hand answers to what clocked reads.
