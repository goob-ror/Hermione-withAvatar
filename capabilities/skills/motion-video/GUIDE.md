# Motion design guide

What separates a professional motion piece from "things sliding around": a clear
story, consistent timing, good easing, readable type, and restraint.

## 1. Story and pacing

- **One idea per scene.** A scene is 2–5 s. A 30 s video is 6–10 scenes, not 20.
- **Reading time:** on-screen text needs ≈ 0.3 s per word + 1 s to notice it.
  A 6-word line stays fully visible ≥ 2.8 s. If it can't, cut words.
- **Structure:** hook (0–2 s, the most interesting thing first) → content scenes →
  payoff → end card (logo / call to action) held ≥ 1.5 s, ending on a still frame.
- **Rhythm:** alternate busy and calm scenes. Let important moments breathe —
  a 0.5 s hold after something lands reads as confidence.
- Write the storyboard as a table: `start–end | on screen | motion | transition`.

## 2. Timing and easing

| Move | Duration |
|---|---|
| Small UI-scale moves (icons, bullets) | 0.3–0.5 s |
| Text and cards entering | 0.5–0.9 s |
| Big moves (full-screen wipes, camera pans) | 0.8–1.4 s |
| Exits | ~60% of the entrance |
| Stagger between siblings | 0.06–0.15 s (letters/words), 0.15–0.3 s (list items) |

- **Never linear** except for constant motion (a rotating loader, a ticker).
- Entrances: ease-out (`cubic-bezier(0.16, 1, 0.3, 1)`). Exits: ease-in
  (`cubic-bezier(0.7, 0, 0.84, 0)`). A→B moves: ease-in-out (`cubic-bezier(0.65, 0, 0.35, 1)`).
  Playful pop: overshoot `cubic-bezier(0.34, 1.56, 0.64, 1)` — use sparingly.
- **Overlap** actions: the next element starts before the previous one finishes
  (stagger), so motion flows instead of queueing.
- Animate `transform` and `opacity` (smooth); `clip-path`, `filter`, SVG
  `stroke-dashoffset` are fine too. Avoid animating layout (`width`, `top`) for
  text; for bars and progress it's fine.
- Distances: entering text travels 24–60 px at 1080p, not across the screen.

## 3. Layout and type

- **Safe area:** keep text ≥ 5% (≈ 100 px at 1080p) from every edge; for 9:16
  social video keep the top 12% and bottom 20% clear of key text (app UI covers it).
- **Sizes at 1080p:** headline 96–160 px, subhead 56–88 px, body 40–56 px, labels
  ≥ 28 px. Nothing under 28 px — video is watched small. For 9:16 at 1080×1920 use
  the same pixel sizes; lines must be shorter (≤ 20 characters).
- One or two typefaces; vary weight and size, not fonts. Tight tracking on big
  headlines (−0.02em), wide tracking on small caps kickers (0.15–0.2em).
- High contrast: light ink on dark, or dark on light, contrast ≥ 7:1 for text.
- **One accent colour** for what matters (the number, the key word, the CTA).
- Align to a grid: a left edge for text, consistent gaps (multiples of 8 px).

## 4. Techniques (all render deterministically)

- **CSS keyframes with delays** — the backbone. Time = `animation-delay`. Use
  `animation-fill-mode: both` so elements wait invisible and stay after.
  The template's `--in` / `--d` variables make scene timing readable.
- **Scenes:** sections that are visible from `--in` to `--out` (template's `.scene`).
  Transitions: fade/rise out the last 0.35 s; or a full-screen colour wipe
  (`clip-path: inset(...)`) covering the cut; or a shared element that moves on.
- **Text by word/letter:** wrap each word in `<span style="--d: …">` with
  `display:inline-block` and stagger the delay (0.06 s per word).
- **Line drawing:** SVG `<path pathLength="1">` with `stroke-dasharray: 1;
  stroke-dashoffset: 1` animated to `0`. Great for underlines, arrows, charts, logos.
- **Numbers counting, charts growing, anything computed:** `window.renderFrame = (t) => { … }`
  (t in seconds). Use `progress(t, start, dur)` + an easing function from the
  template. Keep it pure: the frame at t depends only on t.
- **Canvas / WebGL / three.js:** draw in `renderFrame(t)` from t (or in a
  `requestAnimationFrame` loop — the renderer drives it, one call per frame).
- **GSAP or anime.js** (from a CDN `<script>`, needs internet): build the timeline
  paused and drive it: `window.renderFrame = (t) => tl.seek(t)` (GSAP) or
  `anim.seek(t * 1000)` (anime.js).
- **Images:** logos/screenshots next to the HTML, `<img src="logo.svg">`. Subtle
  "Ken Burns" (scale 1 → 1.08 over the scene) brings stills alive.
- **Video clips inside:** `<video src="clip.mp4" muted>` — the renderer seeks it
  frame by frame, starting when the element first exists.
- **Background life:** a slow gradient shift, drifting shapes or grain keeps
  long holds from looking frozen — keep it subtle (low contrast, slow).
- **Waiting for assets:** if the page must load something async before frame 0,
  set `window.videoReady = promise` — the renderer waits for it.

## 5. Sound

Sound is half the video. Choose by what the video is for:

| Video | Voice | Music | Effects |
|---|---|---|---|
| Explainer / tutorial / announcement | yes, carries the story | soft bed, low | few, subtle |
| Promo / product teaser / intro | optional, a line or two | yes, drives the pace | yes, on every big move |
| Social clip (Reels/Shorts/TikTok) | often (hook spoken in the first 2 s) | yes, upbeat | yes |
| Data story / animated chart | optional | calm bed | ticks on counters, pops on bars |
| Logo reveal / title sequence | no | short, builds to the hit | riser → impact/boom on the reveal |
| Website/slide loop, or "silent" asked | no | no | no |

**Voiceover (your voice)**
- Write for the ear: short sentences, ≈ 2.5 words per second (150 wpm). A 30 s video
  holds ~70 words. One line per scene; record each with `voice_record`.
- Spell out what must be spoken: "twenty twenty-six", "forty percent", "A-P-I" if
  needed. No Markdown, no emoji.
- **Record first, then time the visuals to it.** A scene lasts its line + ~0.6 s.
  Start the first line 0.3–0.8 s in; keep 0.2–0.4 s between lines; the key word on
  screen appears with (or just before) the spoken word.
- On-screen text supports the voice (key words), it doesn't repeat every word.
- Voice volume 1; everything else sits under it.

**Music**
- Default: **compose it** with score.mjs (SCORE.md) — it fits the video exactly:
  same length, sections on the scenes, a drop on the reveal, and `SCORE` times to
  sync the visuals. A library track (`sound_search`) when a real recorded sound or a
  specific genre is wanted; then trim/fade it (`data-trim`, `data-fade-out`).
- Match the energy and the tempo to the edit: calm 70–90 bpm for explainers,
  corporate 100–112 for product videos, hype 120–128 for promos, cinematic 80–95.
- Cuts feel right on the beat: put scene changes on bar lines (`SCORE.bars`).
- Levels: without voice `data-volume` 0.8–1; with voice 0.5–0.7 and the automatic
  duck (`data-duck` 0.3) handles the rest. The renderer masters the whole mix to
  -14 LUFS, so balance the tracks against each other, not to a loudness.

**Sound effects**
- Put them **on the motion**: a whoosh starts ~0.1 s before a fast move and peaks on it;
  a pop lands on the frame an element appears; an impact on the frame a title lands.
- Less is more: effects on the important moves, not on every element. Vary them.
- Levels 0.4–0.8; ticks/clicks 0.3–0.5; impacts and booms can go to 1.
- A riser (2 s) ending exactly at a reveal + an impact on the reveal is the classic
  promo moment.

**Check without hearing it:** the report lists every track's start–end and the
measured loudness; `sound.png` shows the tracks against the frame times and the
mixed waveform; warnings flag cut-off voice, overlapping voice lines and silence.

## 6. Common mistakes

- Everything moves at once, or everything uses the same move — vary and stagger.
- Text gone before it can be read; or tiny text (<28 px).
- Linear easing everywhere (looks robotic) or overshoot everywhere (looks cheap).
- Elements visible at frame 0 that should enter (missing `both` fill mode).
- Content past the safe area or cut off on 9:16.
- A wall of text — video is not slides; one short line at a time.
- Invented facts, numbers, logos or quotes. Use the operator's material only.
- Ending abruptly: always finish on a held end frame (and let the music fade out).
- Narration rushed into scenes that are too short — time the scenes to the recorded voice.

## 7. Formats

| Use | Size | fps |
|---|---|---|
| YouTube, slides, websites | 1920×1080 (16:9) | 30 (60 for fast motion) |
| Shorts / Reels / TikTok | 1080×1920 (9:16) | 30 |
| Instagram/LinkedIn feed | 1080×1080 (1:1) or 1080×1350 (4:5) | 30 |
| Quick draft | half size (960×540) — renders ~3× faster | 30 |

The page is sized by the renderer (`100vw × 100vh` in the template); when you
change the format, re-check font sizes and the safe area with `--still`.
