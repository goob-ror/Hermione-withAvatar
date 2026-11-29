---
name: motion-video
description: Make animated videos (.mp4) with sound — explainers, product promos, title sequences, kinetic typography, animated charts and diagrams, logo reveals, social clips — by designing an HTML/CSS/JS animation, adding your own voiceover, sound effects and music, and rendering it frame by frame. Use whenever the operator asks for a video, animation, motion graphic, intro/outro or "make it move".
---

# Motion video (HTML animation → .mp4)

> **The one rule:** every video is a single HTML page rendered by
> `node {{SKILL_DIR}}/make-video.mjs <scene.html>`. Never record the screen, never
> write your own renderer or ffmpeg/puppeteer script, never install video software.
> Only this script's output shows up for the operator as a video card with a player
> and a Download button; anything else is invisible.

You are the director, designer and animator. The page is your stage: it is exactly
the video's size, time starts at 0 and the renderer captures it at exact moments
(`i / fps` seconds), so every animation must be a function of time — CSS keyframes
with delays, Web Animations, or a `renderFrame(t)` function. The renderer controls
the clock (CSS animations, timers, `requestAnimationFrame`, `performance.now`,
`Date.now`, `<video>`), so the result is smooth and identical on every run.

## The flow

1. **Brief.** Purpose, audience, where it plays (16:9 1920×1080 for YouTube/slides,
   9:16 1080×1920 for Shorts/Reels/TikTok, 1:1 1080×1080 for feeds), length,
   message, brand (colours, fonts, logo files), language. Ask with `ask_user` only for
   what you can't sensibly default — usually format and length.
2. **Storyboard** before any code. Write it in your reply or a short `storyboard.md`:
   scenes with start/end times, what is on screen, what moves and how, the
   transition out. Rules of thumb in `GUIDE.md` (`skill_read motion-video GUIDE.md`):
   reading time, one idea per scene, hold the final frame.
   If the operator wants a script/voiceover first, use the `short-video-script` skill.
   Plan the **sound** in the storyboard too (next step).
3. **Plan and make the sound** — it depends on the video; pick what serves it
   (details and levels in `GUIDE.md` → Sound):
   - **Your voice** when the video explains, tells or sells something and the operator
     wants narration (explainers, tutorials, announcements, "talk over it"):
     `voice_record` one line per scene → `vo-01.wav`, `vo-02.wav` … It returns each
     line's exact length — **record first, then time the scenes to the voice**.
   - **Music** for mood and pace (promos, intros, social clips, anything without
     narration feels empty without it). In order:
     1. the operator's own music file, if they gave one;
     2. **compose it** (default): write a score — tempo, chords, sections that follow
        the storyboard, a build into a drop on the big reveal — and render it:
        `node {{SKILL_DIR}}/score.mjs <folder>/music.json` → `music.wav` +
        `music.times.js` (beats, bars, kicks, drops for syncing the visuals).
        Format, presets and good progressions: `skill_read motion-video SCORE.md`.
     3. a **library track** when the operator wants a real recorded genre (acoustic
        guitar, orchestra, vocals-free pop…): `sound_search` (open-license music from
        Openverse — CC0/public domain or CC BY), then `sound_fetch` the best match. Its
        credit is collected automatically; CC BY must be credited where it's posted.
     ElevenLabs is for your voice only — never for music or effects. Never download
     music from anywhere else (copyrighted tracks get videos taken down).
   - **Sound effects** on the motion (whooshes on transitions, pops on elements
     appearing, an impact when the title lands, ticks on a counter). Free offline kit:
     `node {{SKILL_DIR}}/sounds.mjs kit <folder>/sfx` (whoosh, swipe, riser, reverse,
     pop, click, tick, ding, chime, success, impact, boom, subdrop, crash, typing,
     notify, glitch) — or as `hits` inside the score. Something specific (a door,
     rain, a crowd, a camera shutter) → `sound_search` with `kind: "sfx"`.
   - **Silent** only when the operator asks, or it's a loop for a website/slide.
   If the operator said what they want (e.g. "just music", "no voice"), do exactly that.
4. **Design the look**: a palette (background, ink, one accent), one or two fonts,
   a grid with safe margins, the easing curves you'll use. Consistency is what makes
   it look professional.
5. **Build the scene** with `fs_write`: copy the structure of
   `{{SKILL_DIR}}/template.html` (read it with `skill_read motion-video template.html`)
   into the operator's folder, e.g. `videos/launch-teaser/launch-teaser.html`.
   Put images, logos and fonts next to it and reference them with relative paths.
   Set `<meta name="video" content="width=…, height=…, fps=30, duration=…">`.
   Place the sound with `<audio>` tags (they don't play in the page; the renderer
   mixes them into the video):
   ```html
   <audio data-track="music" src="music.mp3" data-volume="0.5" data-loop></audio>
   <audio data-track="voice" src="vo-01.wav" data-start="0.8"></audio>
   <audio data-track="sfx"   src="sfx/whoosh.wav" data-start="3.4" data-volume="0.7"></audio>
   ```
   `data-start` (s on the video timeline), `data-volume` (0–1+), `data-trim` (skip
   the first s of the file), `data-length`, `data-fade-in` / `data-fade-out` (music
   fades only where it is cut: a trimmed start, or an end the video cuts off — a
   composed score keeps its own ending), `data-loop` (repeat to the end),
   `data-duck` (music level while the voice speaks, default 0.3 — the renderer lowers
   it automatically). WAV, MP3 and OGG all work.
   With a composed score, add `<script src="music.times.js"></script>` and sync
   the motion to `SCORE` (scene cuts on `SCORE.bars`, pulses on `SCORE.kicks`, the
   reveal on `SCORE.drops[0]`) — see SCORE.md.
   The final mix is mastered to **-14 LUFS** (YouTube/TikTok/Instagram level) with
   peaks under -1 dB; `loudness=-16` in the meta tag changes the target.
   **Facts only**: every name, number, claim, logo and quote comes from the operator
   or the sources you read — never invent stats or testimonials to fill a scene.
6. **Render** with `shell_run`:
   `node {{SKILL_DIR}}/make-video.mjs <path to scene.html>`
   (flags: `--size 1080x1920`, `--fps 60`, `--duration 12`, `--out other.mp4`,
   `--bitrate 12` in Mbit/s). It writes `<name>.mp4` and `<name>-preview/`
   (`sheet.jpg` with 8 evenly spaced frames and their times, `frame-01.jpg` …,
   `poster.jpg`, and `sound.png` when it has sound) and prints a JSON report with
   the size, length, codecs, the sound tracks and **warnings** (page errors, missing
   files, "nothing moves", a voice line cut off by the end, overlapping voice lines,
   sound silent or very quiet sources) and `credits` (open-license sound used — also
   written to `<name>-CREDITS.md`).
   Rendering takes about 1–3× the video's length; give `shell_run` a long enough
   timeout for long videos.
7. **Watch it** — always, before you say it's done: `image_view` on
   `<name>-preview/sheet.jpg`, then the frames that matter. To see an exact moment
   (mid-transition, the end card) without rendering the video again:
   `node {{SKILL_DIR}}/make-video.mjs <scene.html> --still 3.5` writes
   `<name>-preview/still-3.50s.jpg` in a second or two. You can do this while
   building, before the first full render. Check:
   - every text is readable and fully on screen (nothing clipped, overlapping, or
     inside the outer 5% safe margin); nothing looks broken mid-animation;
   - the timing matches the storyboard; nothing appears before it's set up;
   - fonts loaded (no fallback Times/Arial unless intended) and images showed;
   - **the sound lines up**: `image_view` on `<name>-preview/sound.png` — one lane per
     track with its start–end, the mixed waveform below and the preview frames' times
     as dashed lines. Each effect sits on its motion, each voice line inside its scene
     with ~0.3 s of air around it, nothing cut off at the end;
   - the `warnings` list is empty.
8. **Fix and re-render** (`fs_edit` the HTML, run step 6 again). Two or three rounds
   of polish at most.
9. **Hand it over:** the .mp4 path, length, size, what's in it (and what the sound
   is: your voice, music, effects). The chat shows it as a player with a Download
   button automatically. Mention anything you couldn't do.

## Hard limits (say so instead of faking it)
- You can't hear the result: judge the sound by the report and `sound.png`, and keep
  levels to the defaults in `GUIDE.md`.
- Music and effects come only from: your score (score.mjs), the offline kit, the
  operator's own files, or Openverse via `sound_search` (CC0 / public domain / CC BY,
  never non-commercial). ElevenLabs is only for your voice.
- CC BY tracks: hand over the credit lines (in the report and `<name>-CREDITS.md`)
  and tell the operator to put them in the post's description.
- No voice available (`voice_record` says so): tell the operator, then make it with
  music + on-screen text instead of skipping the video.
- Up to 180 s, 60 fps, 3840 px on a side. Keep it short: most motion pieces are 5–30 s.
- No live data at render time unless it's in the page: fetch first, then write the
  numbers into the HTML.
- Fonts: system fonts always work; Google Fonts `<link>`s work when online — or put
  `.woff2` files next to the page and use `@font-face` (best).
- Pages can't use `Math.random()` without a seed if you want the same video twice;
  use the seeded `rand()` in the template.

## If something fails
- `"error": "No Chrome or Edge found…"`: tell the operator to install Google Chrome
  (or Microsoft Edge) or set `CHROME_PATH`. Don't install other software.
- `"error": … no video encoder`: the browser found has no WebCodecs encoder — same fix.
- A page error in `warnings`: read it, fix the HTML, render again. Don't switch to
  another tool.
- `sound …: could not read it` / `cannot decode`: wrong path (paths are relative to
  the HTML file) or an unusual format — use WAV, MP3 or OGG.
- "this browser has no audio encoder": the video is made silent; tell the operator
  Chrome or Edge fixes it.
- "every frame is identical": animations never started — usually a missing
  `animation-fill-mode`, a class that is never added, or JS waiting on a real event.
