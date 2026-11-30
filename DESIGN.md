# clocked: the look

A dark broadcast-graphics feel: the clip is the hero, numbers are huge and condensed, everything else is small mono labels. One accent colour does the talking; green and amber only ever mean "good read" and "rough".

## The motif

**Dots, one per frame.** The ball's path is stamped once per frame, so wider gaps mean faster. Past frames are filled orange, frames still to come are hollow cream. The same idea shows up as the logo (dots growing toward a hollow ball), the row of dots under the big number, the mini dots in each shot row, and the empty-state drop zone.

## Colour

| token | value | use |
| --- | --- | --- |
| `--bg` | `#0b0b0a` | page |
| `--panel` / `--panel-2` | `#131312` / `#1a1a18` | cards, selected rows, hover |
| `--line` / `--line-2` | `#262624` / `#33322f` | dividers, outlines |
| `--text` | `#f2ede4` | cream: text, the big number, primary button |
| `--muted` / `--dim` | `#8d8a83` / `#5f5c56` | labels, secondary text |
| `--accent` | `#ff4a1f` | the path, the ring, the selected shot, tags' edge, the measure button |
| `--good` | `#3ec46d` | "good read" tick, "camera" status dot |
| `--rough` | `#f2a516` | "rough" warning, its hatched ± band, its reason text |

Overlays on the video use near-black cards at 86% (`rgba(12,12,11,.86)`) with a 3 px orange left edge.

## Type

- **Barlow Condensed** 600–800: the wordmark, the big top speed (up to 236 px, weight 800, tight tracking, line-height .78), headings ("check the scale"), speed values in tags and shot rows, units set in caps beside them.
- **JetBrains Mono** 400–600: eyebrow labels in caps with 0.16em tracking ("SHOT 2 OF 3 · TOP SPEED"), clip facts, frame counter, axis labels, hints over the video.
- **Inter** (variable): body copy and buttons.

All self-hosted through @fontsource, so the page works offline and on GitHub Pages.

## Layout

- Desktop: header (wordmark · clip facts · unit switch · new clip), then a two-column grid: the video and the graph on the left, a 520 px side column on the right. The side column holds either "check the scale" or the result (big number, verdict, scale table, shot list, save buttons at the bottom).
- Phone (≤ 860 px): one column, in this order: video (edge to edge), big number and verdict, graph, shot list, buttons. Done with `display: contents` on the two columns and `order`, so it's the same markup. On the first page the real clips come right under the drop zone (two cards a row), then "how it works".
- First page: under the drop zone, "OR TRY A REAL CLIP" (eyebrow) with "how close it gets →" on the right, a row of four clip cards, and one line of credits with links under them.
- Bench page (`bench.html`): same header (wordmark, "real clips · 5 clips · wikimedia commons · open licences", units, "check again"). Left: eyebrow "CHECKED IN THIS BROWSER · date", the heading "how close it gets" (Barlow 60 px), a line on how answers are worked out, and the score on the right ("4 / 5", 96 px, "PASS TODAY"); then a table: clip, answer, clocked reads, result. Right (400 px, a left rule): "four things fixed" as a numbered list, a panel note, "still wrong", and the clip credits. Under 1250 px the right column drops below; on a phone the rows stack (thumb and title, then numbers, then the result).
- The video stage keeps the clip's own aspect ratio; overlays are drawn on a canvas over it and badges sit in its top corners (camera status left, frame counter right), controls bottom left, hints bottom right.

## Components

- **Speed tag** (on the video): small caps label above ("TOP · LEFT THE FOOT", "NOW", "AT THE END"), dark card, orange edge, condensed number + mono unit. Smaller on phone-sized pictures.
- **Ring**: orange circle with four ticks on the ball; dashed when the ball is only guessed in that frame.
- **Magnifier** (scale step): a round loupe showing the ball blown up with the measured circle and a ruler, plus "8.8 px wide = 22 cm". It places itself where it covers least (not the badges, controls or the marked distance).
- **Marked distance**: two orange ring dots joined by a line, distance in a pill with an orange outline.
- **Graph / timeline**: speed lines per shot (selected shot orange, other good shots cream, rough shots amber, dashed, with a hatched ± band), a soft ± band for good reads, vertical rise at the kick and fall at the end, numbered markers above each shot's top, dashed "CAMERA CUT" lines, a dotted baseline where the ball isn't seen ("BALL NOT SEEN" on the longest stretch), and a cream playhead with a handle and a tooltip ("0:02.2 · frame 111 / 102 KM/H ± 6"). Drag anywhere to scrub; ← → step one frame.
- **Shot row**: number, start time, mini dots, value (≈ prefix when rough), tick or warning; rough rows add the reason in amber underneath. The selected row gets a panel background and an orange left bar.
- **Status cards** (scale step): found the ball / camera moves or still / camera cuts ("camera swung away once, at 0:02.7 for 0.4 s" when it's a swing, not a cut), with a spinner while the clip is still being read.
- **Camera swing** on the graph: one faint shaded stretch labelled "CAMERA SWINGING" instead of a dashed line per lost frame; the badge says "camera swinging · too fast to follow". The graph's scale follows the shots, and anything faster is held at the top.
- **Clip card** (first page): 16:9 thumbnail with a chip in its bottom-left corner (the overlay-tag look: near-black, 3 px orange edge, mono 11 px: "answer ≈ 110 km/h", "the hard one: a 4 px ball"), title (Inter 15), facts in mono 12 ("fan video · 50 fps"), licence in mono 11 dim. Panel background, 10 px radius, border lightens on hover.
- **Bench row**: 148 px thumbnail (links to the clip on the app), title and facts, the answer as a condensed number with its unit in small caps and how it was worked out in mono under it, clocked's reading the same way (≈ and a softer cream when rough, "rough ± 27 · 4 frames" under it), and the result: a pill (PASS: green outline; MISS: solid orange; CHECKING · 40%: grey outline with a thin orange progress bar), the reason, and "still: …" in dim text when it's not a clean good read.

## Words

Plain, short, lowercase. Say what it saw and why ("side-on to the camera, ball seen in 28 of 30 frames, and both scales agree"; "the ball comes at the camera, so a flat video only sees part of its speed"). Rough numbers are written with ≈.
