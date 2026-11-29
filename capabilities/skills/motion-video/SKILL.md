---
name: motion-video
description: Make animated videos (.mp4) — explainers, product promos, title sequences, kinetic typography, animated charts and diagrams, logo reveals, social clips — by designing an HTML/CSS/JS animation and rendering it frame by frame. Use whenever the operator asks for a video, animation, motion graphic, intro/outro or "make it move".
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
3. **Design the look**: a palette (background, ink, one accent), one or two fonts,
   a grid with safe margins, the easing curves you'll use. Consistency is what makes
   it look professional.
4. **Build the scene** with `fs_write`: copy the structure of
   `{{SKILL_DIR}}/template.html` (read it with `skill_read motion-video template.html`)
   into the operator's folder, e.g. `videos/launch-teaser/launch-teaser.html`.
   Put images, logos and fonts next to it and reference them with relative paths.
   Set `<meta name="video" content="width=…, height=…, fps=30, duration=…">`.
   **Facts only**: every name, number, claim, logo and quote comes from the operator
   or the sources you read — never invent stats or testimonials to fill a scene.
5. **Render** with `shell_run`:
   `node {{SKILL_DIR}}/make-video.mjs <path to scene.html>`
   (flags: `--size 1080x1920`, `--fps 60`, `--duration 12`, `--out other.mp4`,
   `--bitrate 12` in Mbit/s). It writes `<name>.mp4` and `<name>-preview/`
   (`sheet.jpg` with 8 evenly spaced frames and their times, `frame-01.jpg` …,
   `poster.jpg`) and prints a JSON report with the size, length, codec and
   **warnings** (page errors, missing files, "nothing moves").
   Rendering takes about 1–3× the video's length; give `shell_run` a long enough
   timeout for long videos.
6. **Watch it** — always, before you say it's done: `image_view` on
   `<name>-preview/sheet.jpg`, then the frames that matter. To see an exact moment
   (mid-transition, the end card) without rendering the video again:
   `node {{SKILL_DIR}}/make-video.mjs <scene.html> --still 3.5` writes
   `<name>-preview/still-3.50s.jpg` in a second or two. You can do this while
   building, before the first full render. Check:
   - every text is readable and fully on screen (nothing clipped, overlapping, or
     inside the outer 5% safe margin); nothing looks broken mid-animation;
   - the timing matches the storyboard; nothing appears before it's set up;
   - fonts loaded (no fallback Times/Arial unless intended) and images showed;
   - the `warnings` list is empty.
7. **Fix and re-render** (`fs_edit` the HTML, run step 5 again). Two or three rounds
   of polish at most.
8. **Hand it over:** the .mp4 path, length, size, and one line on what's in it. The
   chat shows it as a player with a Download button automatically. Mention anything
   you couldn't do (e.g. no sound — see below).

## Hard limits (say so instead of faking it)
- **No audio track.** Videos are silent. If the operator wants music or a voiceover,
  say they can add it in an editor (or with AutoClip/Content Forge if available).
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
- "every frame is identical": animations never started — usually a missing
  `animation-fill-mode`, a class that is never added, or JS waiting on a real event.
