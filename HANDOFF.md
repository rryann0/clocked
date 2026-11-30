# hand-off: where clocked stands

_First version, 29 nov 2026._

## Done and checked

The whole flow works in real Chrome: drop a clip (or "try a drawn test clip") → tap the ball → pick the sport → optionally tap two spots and give the distance → measure → result.

- **Result**: the path stamped once per frame on the video (filled behind, hollow ahead), a ring on the ball, speed tags where it set off, where it ended and "now"; one huge top speed per shot with ± and "good read"/"rough" plus the reason; the speed graph that is also the timeline (drag, ← →, numbered shots, camera cuts, "ball not seen" stretches, hatched range for rough shots); the shot list; km/h, mph and m/s; "save marked-up video" (encoded in the page, mp4) and "speeds as csv".
- **Scale check**: snaps to the tapped ball and reads its size (magnifier shows "8.8 px wide = 22 cm"), sport presets with known distances, two draggable dots, and "ball and mark agree · 1% apart" (or a warning when they don't). Cards say whether the camera moves and where the cuts are, worked out in the background while you pick.
- **Fixing**: "fix the ball", then tap the ball, puts the path back on it from that frame. It re-links instantly with no re-scan.
- **Phone**: one column at 390 wide, no sideways scroll.

Checks (`npm run check`): 15 unit tests (camera follow, ball sizing incl. motion blur, speed math, depth → rough, mark agree/disagree, the whole drawn clip end to end, and picking the ball late so it's followed backward), the build, and 3 playwright tests in Chrome (measure + units + scrubbing + csv + video save, the marked distance, a broken file).

On the drawn test clip (true speeds known) the page reads:

| shot | truth | clocked |
| --- | --- | --- |
| pass, camera still | 43.2 km/h | 42 km/h, good read |
| hard shot, camera panning after it | 113 km/h | 113–114 km/h, good read ± 6 |
| after a cut, coming at the camera | 92 km/h | ≈95 km/h, rough ± 54 |

Pictures of the real page are in the idea folder (`built-result.png`, `built-scale.png`, `built-phone.png`).

## Not tested yet: real footage

Everything above is on a drawn clip. The plan's tuning step is still to do: **2 or 3 of Ryan's own clips** (a side-on kick or throw, and one tv clip). Expect to tune:

- `findBlobs` thresholds (`s ≥ 0.4` region, colour tolerance `0.45 × contrast`) on real grass, crowds, lighting and compression.
- The tracker's look-alike handling (`P_DETECT`, `KICK_SHARE`, clutter density) when there are many white things.
- The camera follower on real pans with motion blur, scoreboard graphics and crowd motion.
- The brightness curve in `image.ts` (power 1.9) if sizes read high or low on real video.

`scripts/debug-mp4.ts` is the quickest way to see what the analysis does on a file in node; it's the same code the page runs.

## Changed from the plan

- **No downloaded ball-finding model.** The plan mentioned a 10–25 MB model to find the ball by itself. A general detector can't see a 7-pixel tv ball, so v1 has you tap the ball once and finds it by its colour and size from there, in every frame and after cuts. Nothing gets downloaded. A model could still help with close-ups and auto-picking (see next).
- Camera following uses textured background spots (crowd, boards, line crossings), not pitch lines specifically.

## Known limits

- One camera model per frame (pan + zoom + turn). Wide tv shots with strong perspective can leave a ~1–2% bias while panning (allowed for in the ±).
- A ball crossing a white line, or touching a player, is lost for those frames (filled by the path either side; counted as "not seen").
- Depth needs the lens, which a video doesn't record: shots toward/away from the camera use a likely lens (1.2 × width) with a range of 0.8–2.2 × width, hence the wide ± on rough shots.
- Slow-motion clips play back slower than real time, so speeds read low. No slow-mo setting yet.
- Clips the browser's decoder can't read fall back to stepping a hidden video, which is slower (fine for short clips).
- Very long or 4K clips: frames are capped at 1920 wide; the scan runs on the main page (about 5 ms a frame on this Mac), with progress shown.

## Next

1. Tune on Ryan's real clips (above). Add one or two of them as fixtures with hand-measured answers.
2. A slow-mo factor (×2, ×4, ×8) on the scale step.
3. Optional auto-pick: suggest the ball on the first frame (a small detector for close-ups, or the moving round blob for tv).
4. Track the ball's size per frame more robustly (it currently reads it from every blob; occlusions by a foot can dent it).
5. Move the scan into a worker if long 4K clips feel slow.
6. Publish: push to GitHub and turn on Pages (the workflow is already there).

## Working on it

See `CLAUDE.md` for the code map and commands. On this Mac run Node natively: `arch -arm64 env PATH=$HOME/.nvm/versions/node/v25.1.0/bin:$PATH npm run check` (the default shell's Node runs under Rosetta and is too old for Vite 8).
