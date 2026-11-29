#!/usr/bin/env node
/**
 * Hermione's video maker: an HTML/CSS/JS animation → an .mp4, frame by frame.
 *
 *   node capabilities/skills/motion-video/make-video.mjs <scene.html>
 *        [--out file.mp4] [--size 1920x1080] [--fps 30] [--duration 8] [--bitrate 8] [--no-preview]
 *   node …/make-video.mjs <scene.html> --still 3.5      (one frame → <name>-preview/still-3.50s.jpg)
 *
 * How it works: the page opens in headless Chrome/Edge with a virtual clock —
 * performance.now, Date.now, requestAnimationFrame, setTimeout/setInterval,
 * every CSS animation/transition and Web Animation, <video> elements and the
 * page's own `window.renderFrame(t)` all follow it. Each frame the clock is set
 * to exactly i/fps, the page is captured, and Chrome's WebCodecs encoder turns
 * the frames into H.264 (VP9/AV1 if H.264 is missing) inside an .mp4. No ffmpeg.
 *
 * Settings come from <meta name="video" content="width=1920, height=1080, fps=30, duration=8, poster=4">
 * in the page; flags override them. Without a duration it is read from the
 * page's CSS animations.
 *
 * Writes <name>.mp4 next to the page (or --out), and <name>-preview/
 * (poster.jpg, frame-01.jpg … at evenly spaced times, sheet.jpg with all of
 * them), then prints a JSON report.
 */
import { createHash } from 'crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { createRequire } from 'module'
import os from 'os'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const started = Date.now()

/* ------------------------------------------------------------------ */
/* Arguments and settings                                              */
/* ------------------------------------------------------------------ */

const argv = process.argv.slice(2)
const flags = {}
const positional = []
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (!a.startsWith('--')) positional.push(a)
  else if (a.includes('=')) flags[a.slice(2, a.indexOf('='))] = a.slice(a.indexOf('=') + 1)
  else if (a === '--no-preview') flags['no-preview'] = true
  else flags[a.slice(2)] = argv[++i]
}
const htmlArg = positional[0]
if (!htmlArg) {
  console.error(
    'usage: node make-video.mjs <scene.html> [--out file.mp4] [--size 1920x1080] [--fps 30] [--duration 8] [--bitrate 8] [--no-preview] | --still <seconds>',
  )
  process.exit(2)
}
const htmlPath = path.resolve(htmlArg)
if (!existsSync(htmlPath)) fail(`no such file: ${htmlPath}`)

const warnings = []
const meta = readMeta(readFileSync(htmlPath, 'utf8'))
const num = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v))
const size = typeof flags.size === 'string' ? flags.size.toLowerCase().split('x').map(Number) : []
let width = num(size[0]) ?? num(flags.width) ?? num(meta.width) ?? 1920
let height = num(size[1]) ?? num(flags.height) ?? num(meta.height) ?? 1080
const fps = clamp(Math.round(num(flags.fps) ?? num(meta.fps) ?? 30), 1, 60)
let duration = num(flags.duration) ?? num(meta.duration)
const posterAt = num(flags.poster) ?? num(meta.poster)
const bitrateMbps = num(flags.bitrate) ?? num(meta.bitrate)
/** Integrated loudness of the sound, LUFS: -14 is what YouTube, TikTok, Instagram and Spotify play at. */
const loudnessTarget = clamp(num(flags.loudness) ?? num(meta.loudness) ?? -14, -30, -8)

if (!Number.isFinite(width) || !Number.isFinite(height) || width < 16 || height < 16)
  fail(`bad size ${width}x${height}`)
if (width > 3840 || height > 3840) fail(`${width}x${height} is too big — 3840 px on a side at most`)
// H.264 wants even sizes.
if (width % 2 || height % 2) {
  warnings.push(`size ${width}x${height} rounded up to even numbers`)
  width += width % 2
  height += height % 2
}

const outPath = path.resolve(typeof flags.out === 'string' ? flags.out : htmlPath.replace(/\.html?$/i, '') + '.mp4')
if (!/\.mp4$/i.test(outPath)) fail('--out must end in .mp4')
const name = path.basename(outPath, path.extname(outPath))
const previewDir = path.join(path.dirname(outPath), `${name}-preview`)
mkdirSync(path.dirname(outPath), { recursive: true })

/* ------------------------------------------------------------------ */
/* Browser                                                             */
/* ------------------------------------------------------------------ */

const { chromium } = require(resolveDep('playwright-core'))
const muxerScript = resolveDep('mp4-muxer') // require entry = the browser bundle (global Mp4Muxer)
const chromePath = findChrome()
if (!chromePath) {
  fail(
    'No Chrome or Edge found to render with. Install Google Chrome (or Microsoft Edge), or set CHROME_PATH to its program file.',
  )
}

let browser

async function render() {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  page.setDefaultTimeout(30_000)
  const errors = new Set()
  page.on('pageerror', (e) => errors.add(`page error: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.add(`console error: ${m.text()}`)
  })
  page.on('requestfailed', (r) => errors.add(`could not load ${r.url()} (${r.failure()?.errorText ?? 'failed'})`))
  await page.addInitScript(CLOCK)
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load', timeout: 60_000 })
  await page.evaluate(() => window.__hv.ready())

  // --still <s>: one frame at that moment (stepping the clock there frame by frame,
  // so code that builds up state over time looks exactly as in the video).
  const stillAt = num(flags.still)
  if (stillAt !== undefined) {
    if (!Number.isFinite(stillAt) || stillAt < 0) throw new Error('--still needs a time in seconds')
    const last = Math.round(stillAt * fps)
    for (let i = 0; i <= last; i++) await page.evaluate((ms) => window.__hv.seek(ms), (i * 1000) / fps)
    mkdirSync(previewDir, { recursive: true })
    const still = path.join(previewDir, `still-${stillAt.toFixed(2)}s.jpg`)
    await page.screenshot({ path: still, type: 'jpeg', quality: 92 })
    for (const e of [...errors].slice(0, 10)) warnings.push(e)
    return { still, t: round(last / fps), width, height, warnings }
  }

  // The encoder lives in its own page (a secure file:// one, so WebCodecs is there).
  const encPage = await ctx.newPage()
  const encHtml = path.join(os.tmpdir(), `hermione-encoder-${process.pid}.html`)
  writeFileSync(encHtml, '<!doctype html><title>encoder</title>')
  await encPage.goto(pathToFileURL(encHtml).href)
  rmSync(encHtml, { force: true })
  await encPage.addScriptTag({ path: muxerScript })
  await encPage.addScriptTag({ content: ENCODER })

  // Sound: the page's <audio data-track=…> elements, read and decoded up front.
  const tracks = []
  for (const t of await page.evaluate(() => window.__hv.audioTracks())) {
    const label = t.src ? decodeURIComponent(t.src.split('/').pop() || t.src) : '(no src)'
    let bytes = null
    try {
      if (!t.src) throw new Error('no src')
      if (t.src.startsWith('file:')) bytes = readFileSync(fileURLToPath(t.src))
      else if (/^https?:/.test(t.src)) {
        const r = await fetch(t.src, { signal: AbortSignal.timeout(30_000) })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        bytes = Buffer.from(await r.arrayBuffer())
      } else throw new Error('unsupported address')
    } catch (err) {
      warnings.push(`sound ${label}: could not read it (${err?.message ?? err}) — left out`)
      continue
    }
    tracks.push({ ...t, label, path: t.src.startsWith('file:') ? fileURLToPath(t.src) : t.src, bytes })
  }
  if (tracks.length) {
    const lens = await encPage.evaluate(
      (files) => window.__enc.decode(files),
      tracks.map((t) => t.bytes.toString('base64')),
    )
    tracks.forEach((t, i) => {
      t.index = i
      t.fileSeconds = lens[i].seconds ?? 0
      if (lens[i].error) warnings.push(`sound ${t.label}: cannot decode (${lens[i].error}) — use WAV, MP3 or OGG`)
      delete t.bytes
    })
  }
  const playable = tracks.filter((t) => t.fileSeconds > 0)
  /** Where a track ends without the video cutting it (looped music has no end of its own). */
  const naturalEnd = (t) => t.start + (t.length ?? Math.max(0, t.fileSeconds - t.trim))

  if (!Number.isFinite(duration)) {
    const auto = await page.evaluate(() => window.__hv.autoDuration())
    const audioEnd = Math.max(0, ...playable.filter((t) => t.kind !== 'music' && !t.loop).map(naturalEnd))
    const end = Math.max(auto, audioEnd)
    if (end > 0) {
      duration = Math.round((end + 0.5) * 100) / 100 // half a second of hold at the end
      warnings.push(
        `no duration set — used ${duration} s from the ${audioEnd > auto ? 'voice/sound effects' : 'CSS animations'} (set duration= in <meta name="video">)`,
      )
    } else {
      duration = 5
      warnings.push(
        'no duration set and none found in the CSS animations — rendered 5 s (set duration= in <meta name="video">)',
      )
    }
  }
  duration = clamp(duration, 0.1, 180)
  const frameCount = Math.max(1, Math.round(duration * fps))
  const videoSeconds = frameCount / fps

  const bitrate = Math.round(clamp(bitrateMbps ? bitrateMbps * 1e6 : width * height * fps * 0.12, 1e6, 50e6))
  const codecs = await encPage.evaluate(
    ([w, h, f, b, a]) => window.__enc.init(w, h, f, b, a),
    [width, height, fps, bitrate, playable.length > 0],
  )
  if (!codecs) {
    throw new Error(
      `this browser (${chromePath}) has no video encoder (WebCodecs H.264/VP9/AV1). Use Google Chrome or Microsoft Edge (set CHROME_PATH).`,
    )
  }
  const codec = codecs.video

  let audio = null
  if (playable.length) {
    if (!codecs.audio) warnings.push('this browser has no audio encoder (AAC/Opus) — the video was made without sound')
    const plan = playable.map((t) => {
      const end = Math.min(
        videoSeconds,
        t.loop || t.length != null ? t.start + (t.length ?? videoSeconds) : naturalEnd(t),
      )
      if (t.start >= videoSeconds)
        warnings.push(`sound ${t.label} starts at ${t.start} s, after the video ends (${round(videoSeconds)} s)`)
      else if (t.kind !== 'music' && !t.loop && naturalEnd(t) > videoSeconds + 0.05)
        warnings.push(
          `sound ${t.label} is cut off: it runs to ${round(naturalEnd(t))} s but the video ends at ${round(videoSeconds)} s — make the video longer`,
        )
      return {
        index: t.index,
        kind: t.kind,
        start: t.start,
        end,
        volume: t.volume,
        trim: t.trim,
        // Music fades only where it is cut: into a trimmed start, out of a cut-off end
        // (a composed score has its own intro and ending).
        fadeIn: Math.max(0, t.fadeIn ?? (t.kind === 'music' && t.trim > 0 ? 1 : 0)),
        fadeOut: Math.max(
          0,
          t.fadeOut ?? (t.kind === 'music' && (t.loop || naturalEnd(t) > videoSeconds + 0.05) ? 2 : 0),
        ),
        loop: t.loop,
        duck: t.duck,
      }
    })
    const voices = plan.filter((t) => t.kind === 'voice').sort((x, y) => x.start - y.start)
    for (let k = 1; k < voices.length; k++) {
      if (voices[k].start < voices[k - 1].end - 0.05)
        warnings.push(
          `voice lines overlap at ${round(voices[k].start)} s (${tracks[voices[k - 1].index].label} and ${tracks[voices[k].index].label})`,
        )
    }
    const levels = await encPage.evaluate(
      ([p, d, l]) => window.__enc.mix(p, d, l),
      [plan, videoSeconds, loudnessTarget],
    )
    audio = {
      codec: codecs.audio,
      peak: round(levels.peak),
      peakDb: round(20 * Math.log10(Math.max(1e-6, levels.peak))),
      loudness: Number.isFinite(levels.loudness) ? round(levels.loudness) : null,
      loudnessTarget,
      tracks: plan.map((t) => ({
        kind: t.kind,
        file: tracks[t.index].path,
        start: round(t.start),
        end: round(t.end),
        volume: t.volume,
        ...(t.loop ? { loop: true } : {}),
      })),
      wave: levels.wave,
    }
    if (!Number.isFinite(levels.loudness)) warnings.push('the sound is silent — check the files and data-volume')
    else if (levels.gainDb > 18)
      warnings.push(
        `the mix needed +${round(levels.gainDb)} dB to reach ${loudnessTarget} LUFS — the sources are very quiet`,
      )
    else if (Math.abs(levels.loudness - loudnessTarget) > 1)
      warnings.push(
        `loudness ${round(levels.loudness)} LUFS, target ${loudnessTarget} — very peaky material (lots of silence or hits); check the mix`,
      )
  }

  // Preview frames: evenly spaced, plus the poster.
  const previewCount = Math.min(8, frameCount)
  const previewIdx = new Set(
    Array.from({ length: previewCount }, (_, k) => Math.round(((k + 0.5) * frameCount) / previewCount - 0.5)),
  )
  const posterIdx = clamp(Math.round((Number.isFinite(posterAt) ? posterAt : duration * 0.5) * fps), 0, frameCount - 1)
  const previews = []
  let poster = null
  if (!flags['no-preview']) mkdirSync(previewDir, { recursive: true })

  const hashes = new Set()
  let pending = Promise.resolve()
  for (let i = 0; i < frameCount; i++) {
    const t = (i * 1000) / fps
    await page.evaluate((ms) => window.__hv.seek(ms), t)
    const shot = await page.screenshot({ type: 'jpeg', quality: 92 })
    hashes.add(createHash('sha1').update(shot).digest('hex'))
    // Encode while the next frame is captured.
    await pending
    pending = encPage.evaluate(([b64, k]) => window.__enc.add(b64, k), [shot.toString('base64'), i])
    if (!flags['no-preview']) {
      if (previewIdx.has(i)) {
        const file = path.join(previewDir, `frame-${String(previews.length + 1).padStart(2, '0')}.jpg`)
        writeFileSync(file, shot)
        previews.push({ t: round(t / 1000), path: file })
      }
      if (i === posterIdx) {
        poster = path.join(previewDir, 'poster.jpg')
        writeFileSync(poster, shot)
      }
    }
  }
  await pending
  const b64 = await encPage.evaluate(() => window.__enc.finish())
  const bytes = Buffer.from(b64, 'base64')
  writeFileSync(outPath, bytes)

  let sheet = null
  if (!flags['no-preview'] && previews.length) {
    sheet = path.join(previewDir, 'sheet.jpg')
    await makeSheet(ctx, previews, sheet)
  }
  // Credits: every track fetched with sound_fetch has a .credit.json beside it.
  const credits = []
  for (const t of tracks) {
    if (!t.path || /^https?:/.test(t.path)) continue
    try {
      const c = JSON.parse(readFileSync(`${t.path}.credit.json`, 'utf8'))
      if (c?.line && !credits.some((x) => x.line === c.line))
        credits.push({
          line: c.line,
          license: c.license ?? null,
          page: c.page ?? null,
          required: !!c.creditRequired,
          file: t.path,
        })
    } catch {
      /* no credit file: her own voice, composed or kit sound */
    }
  }
  let creditsFile = null
  if (credits.length) {
    creditsFile = path.join(path.dirname(outPath), `${name}-CREDITS.md`)
    const body = [
      `# Credits — ${name}.mp4`,
      '',
      credits.some((c) => c.required)
        ? 'Put these lines in the description wherever the video is posted (the CC BY license requires it).'
        : 'Public-domain sound: no credit required, listed for reference.',
      '',
      ...credits.map((c) => `- ${c.line}${c.page ? ` — ${c.page}` : ''}`),
      '',
    ].join('\n')
    writeFileSync(creditsFile, body)
  }

  let soundTimeline = null
  if (!flags['no-preview'] && audio) {
    soundTimeline = path.join(previewDir, 'sound.png')
    await makeSoundTimeline(ctx, audio, previews, videoSeconds, soundTimeline)
  }

  // The page loading its own <audio> files is noise: the sound is read here and reported above.
  const soundUrls = new Set(tracks.map((t) => t.src))
  const audioNoise = (e) =>
    /net::ERR_ABORTED|Failed to load resource/.test(e) ||
    [...soundUrls].some((u) => e.includes(u)) ||
    /could not load .*\.(wav|mp3|ogg|m4a|aac|flac)\b/i.test(e)
  for (const e of [...errors].filter((e) => !audioNoise(e)).slice(0, 10)) warnings.push(e)
  if (hashes.size === 1 && frameCount > 1)
    warnings.push(
      'every frame is identical — nothing moves. Check the animations start (classes, delays, renderFrame).',
    )
  else if (hashes.size < Math.min(frameCount, 4))
    warnings.push(`only ${hashes.size} different frames in ${frameCount} — the video is almost still`)

  return {
    video: outPath,
    poster,
    sheet,
    frames: previews,
    width,
    height,
    fps,
    duration: round(frameCount / fps),
    frameCount,
    distinctFrames: hashes.size,
    codec,
    bitrate,
    audio: audio
      ? {
          codec: audio.codec,
          loudness: audio.loudness,
          loudnessTarget: audio.loudnessTarget,
          peakDb: audio.peakDb,
          tracks: audio.tracks,
        }
      : null,
    credits,
    creditsFile,
    soundTimeline,
    bytes: bytes.length,
    renderSeconds: round((Date.now() - started) / 1000),
    browser: chromePath,
    warnings,
  }
}

/**
 * The sound as a picture: one lane per track (kind, file, start–end), the mixed
 * waveform under them, a ruler in seconds and the preview frames' times —
 * so she can check that voice, effects and music land where the visuals are.
 */
async function makeSoundTimeline(ctx, audio, frames, seconds, file) {
  const W = 1600
  const left = 230
  const lane = 30
  const x = (t) => left + ((W - left - 20) * t) / seconds
  const colors = { voice: '#7cc4ff', music: '#c39bff', sfx: '#ffcf7a' }
  const esc = (v) => String(v).replace(/[<&>"]/g, (c) => `&#${c.charCodeAt(0)};`)
  let y = 40
  let svg = ''
  for (let t = 0; t <= seconds + 1e-6; t += seconds > 40 ? 5 : 1) {
    svg += `<line x1="${x(t)}" y1="24" x2="${x(t)}" y2="9999" stroke="#2a2830"/><text x="${x(t) + 3}" y="18" fill="#8e8791" font-size="12">${round(t)}s</text>`
  }
  for (const f of frames)
    svg += `<line x1="${x(f.t)}" y1="24" x2="${x(f.t)}" y2="9999" stroke="#5a4a30" stroke-dasharray="3 3"/>`
  for (const t of audio.tracks) {
    const c = colors[t.kind] ?? '#9fe0a8'
    const name = path.basename(String(t.file))
    svg += `<text x="10" y="${y + 19}" fill="${c}" font-size="13">${esc(t.kind)} · ${esc(name.length > 22 ? name.slice(0, 21) + '…' : name)}</text>`
    svg += `<rect x="${x(t.start)}" y="${y + 4}" width="${Math.max(2, x(t.end) - x(t.start))}" height="${lane - 8}" rx="4" fill="${c}" opacity="0.75"/>`
    svg += `<text x="${x(t.start) + 5}" y="${y + 19}" fill="#111" font-size="12">${round(t.start)}–${round(t.end)} s${t.loop ? ' (loop)' : ''} · vol ${t.volume}</text>`
    y += lane
  }
  const waveTop = y + 14
  const waveH = 120
  const mid = waveTop + waveH / 2
  svg += `<text x="10" y="${mid + 4}" fill="#d7d2cf" font-size="13">mix · ${audio.loudness ?? '—'} LUFS · peak ${audio.peakDb} dB</text>`
  const pts = audio.wave.map((v, i) => [left + ((W - left - 20) * i) / audio.wave.length, v])
  svg += `<path d="M${pts.map(([px, v]) => `${px.toFixed(1)},${(mid - (v * waveH) / 2).toFixed(1)}`).join('L')}L${pts
    .reverse()
    .map(([px, v]) => `${px.toFixed(1)},${(mid + (v * waveH) / 2).toFixed(1)}`)
    .join('L')}Z" fill="#e7c78d" opacity="0.85"/>`
  const H = waveTop + waveH + 20
  const page = await ctx.newPage()
  await page.setViewportSize({ width: W, height: H })
  await page.setContent(
    `<!doctype html><style>body{margin:0;background:#111;font-family:system-ui,sans-serif}</style><svg width="${W}" height="${H}" font-family="system-ui,sans-serif">${svg}</svg>`,
  )
  await page.screenshot({ path: file, type: 'png' })
  await page.close()
}

/** One image with every preview frame and its time, for a single look. */
async function makeSheet(ctx, frames, file) {
  const cols = frames.length > 4 ? 4 : frames.length
  const cellW = 480
  const cellH = Math.round((cellW * height) / width)
  const page = await ctx.newPage()
  await page.setViewportSize({ width: cols * cellW + (cols + 1) * 8, height: 200 })
  const cells = frames
    .map(
      (f) =>
        `<figure><img src="data:image/jpeg;base64,${readFileSync(f.path).toString('base64')}"><figcaption>${f.t.toFixed(2)} s</figcaption></figure>`,
    )
    .join('')
  await page.setContent(
    `<!doctype html><style>body{margin:0;padding:8px;background:#111;display:grid;grid-template-columns:repeat(${cols},${cellW}px);gap:8px;font:600 14px system-ui,sans-serif;color:#eee}figure{margin:0}img{display:block;width:${cellW}px;height:${cellH}px;object-fit:contain;background:#000}figcaption{padding:4px 2px}</style>${cells}`,
  )
  await page.screenshot({ path: file, type: 'jpeg', quality: 85, fullPage: true })
  await page.close()
}

/* ------------------------------------------------------------------ */
/* In the page: the virtual clock                                       */
/* ------------------------------------------------------------------ */

const CLOCK = `(() => {
  if (window.__hv) return
  let now = 0
  const base = Date.now()
  const realRaf = window.requestAnimationFrame.bind(window)
  const realTimeout = window.setTimeout.bind(window)
  performance.now = () => now
  Date.now = () => base + now
  const RealDate = Date
  // new Date() with no arguments follows the clock too.
  window.Date = new Proxy(RealDate, {
    construct(target, args) { return args.length ? new target(...args) : new target(base + now) },
    apply(target, self, args) { return new target(base + now).toString() },
  })

  let rafId = 0
  let rafs = new Map()
  window.requestAnimationFrame = (cb) => { rafs.set(++rafId, cb); return rafId }
  window.cancelAnimationFrame = (id) => { rafs.delete(id) }

  let timerId = 0
  const timers = new Map()
  let pumping = false
  const pump = () => {
    if (pumping) return
    pumping = true
    realTimeout(() => { pumping = false; fire() }, 0)
  }
  window.setTimeout = (fn, ms, ...args) => {
    timers.set(++timerId, { fn, at: now + Math.max(0, Number(ms) || 0), args })
    if (!(Number(ms) > 0)) pump()
    return timerId
  }
  window.setInterval = (fn, ms, ...args) => {
    const every = Math.max(1, Number(ms) || 0)
    timers.set(++timerId, { fn, at: now + every, every, args })
    return timerId
  }
  window.clearTimeout = window.clearInterval = (id) => { timers.delete(id) }
  function fire() {
    for (let guard = 0; guard < 10000; guard++) {
      let next = null
      for (const [id, t] of timers) if (t.at <= now && (!next || t.at < next[1].at)) next = [id, t]
      if (!next) return
      const [id, t] = next
      if (t.every) t.at += t.every
      else timers.delete(id)
      try { typeof t.fn === 'function' ? t.fn(...t.args) : (0, eval)(String(t.fn)) } catch (e) { console.error(e) }
    }
  }

  const births = new WeakMap()
  const frame = () => new Promise((r) => realRaf(() => r()))

  window.__hv = {
    async ready() {
      if (document.fonts) await document.fonts.ready
      await Promise.all([...document.images].map((img) => img.decode().catch(() => {})))
      if (window.videoReady && typeof window.videoReady.then === 'function') await window.videoReady
      await frame()
    },
    /** The sound: every <audio> in the page, read from its data- attributes. */
    audioTracks() {
      return [...document.querySelectorAll('audio')].map((a) => {
        const kind = String(a.dataset.track || 'sfx').toLowerCase()
        const n = (k, d) => {
          const v = a.dataset[k]
          return v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v)
        }
        const music = kind === 'music'
        return {
          src: a.getAttribute('src') ? a.src : (a.querySelector('source') ? a.querySelector('source').src : ''),
          kind,
          start: Math.max(0, n('start', 0)),
          volume: Math.max(0, n('volume', 1)),
          trim: Math.max(0, n('trim', 0)),
          length: n('length', null),
          fadeIn: n('fadeIn', null),
          fadeOut: n('fadeOut', null),
          loop: a.loop || 'loop' in a.dataset,
          duck: Math.max(0, Math.min(1, n('duck', music ? 0.3 : 1))),
        }
      })
    },
    autoDuration() {
      let end = 0
      for (const a of document.getAnimations()) {
        const e = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming().endTime : 0
        if (Number.isFinite(e) && e > end) end = e
      }
      return end / 1000
    },
    async seek(ms) {
      now = ms
      fire()
      const due = rafs
      rafs = new Map()
      for (const cb of due.values()) { try { cb(now) } catch (e) { console.error(e) } }
      if (typeof window.renderFrame === 'function') await window.renderFrame(ms / 1000)
      for (const a of document.getAnimations()) {
        if (!births.has(a)) births.set(a, now)
        a.pause()
        a.currentTime = Math.max(0, now - births.get(a))
      }
      const seeks = []
      for (const v of document.querySelectorAll('video')) {
        if (!births.has(v)) births.set(v, now)
        v.muted = true
        v.pause()
        const want = Math.max(0, (now - births.get(v)) / 1000)
        const target = v.loop && v.duration > 0 ? want % v.duration : Math.min(want, v.duration || want)
        if (Math.abs(v.currentTime - target) > 0.001) {
          seeks.push(new Promise((r) => { v.addEventListener('seeked', r, { once: true }); realTimeout(r, 3000) }))
          v.currentTime = target
        }
      }
      await Promise.all(seeks)
    },
  }
})()`

/* ------------------------------------------------------------------ */
/* In the encoder page: WebCodecs + mp4-muxer                           */
/* ------------------------------------------------------------------ */

const ENCODER = `(() => {
  let encoder, muxer, fps, failure = null
  let audioCodec = null
  const SR = 48000
  const decoded = []
  const b64bytes = (b64) => {
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k)
    return bytes
  }
  function avcLevel(w, h, f) {
    const mbs = Math.ceil(w / 16) * Math.ceil(h / 16)
    const levels = [[3600, 108000, '1f'], [8192, 245760, '28'], [8704, 522240, '2a'], [22080, 589824, '32'], [36864, 983040, '33'], [36864, 2073600, '34'], [139264, 4177920, '3c'], [139264, 8355840, '3d'], [139264, 16711680, '3e']]
    const hit = levels.find(([max, rate]) => mbs <= max && mbs * f <= rate)
    return (hit || levels[levels.length - 1])[2]
  }
  /** Integrated loudness, ITU-R BS.1770 (K-weighting, 400 ms blocks, absolute and relative gates), in LUFS. */
  function lufs(L, R) {
    const kw = (x) => {
      const st = [[1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585], [1, -2, 1, -1.99004745483398, 0.99007225036621]]
      let src = x
      for (const [b0, b1, b2, a1, a2] of st) {
        const y = new Float32Array(src.length)
        let x1 = 0, x2 = 0, y1 = 0, y2 = 0
        for (let i = 0; i < src.length; i++) {
          const v = b0 * src[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
          x2 = x1; x1 = src[i]; y2 = y1; y1 = v
          y[i] = v
        }
        src = y
      }
      return src
    }
    const kl = kw(L)
    const kr = kw(R)
    const block = Math.round(0.4 * SR)
    const hop = Math.round(0.1 * SR)
    const z = []
    for (let s0 = 0; s0 + block <= kl.length; s0 += hop) {
      let acc = 0
      for (let i = s0; i < s0 + block; i++) acc += kl[i] * kl[i] + kr[i] * kr[i]
      z.push(acc / block)
    }
    if (!z.length) {
      let acc = 0
      for (let i = 0; i < kl.length; i++) acc += kl[i] * kl[i] + kr[i] * kr[i]
      z.push(acc / Math.max(1, kl.length))
    }
    const loud = (m) => -0.691 + 10 * Math.log10(m)
    const abs = z.filter((m) => m > 0 && loud(m) > -70)
    if (!abs.length) return -Infinity
    const rel = loud(abs.reduce((a, b) => a + b, 0) / abs.length) - 10
    const gated = abs.filter((m) => loud(m) > rel)
    return loud(gated.reduce((a, b) => a + b, 0) / gated.length)
  }
  /** Look-ahead peak limiter (3 ms ahead, 80 ms release) to a ceiling, in place. */
  function limit(L, R, ceil) {
    const n = L.length
    const la = Math.round(0.003 * SR)
    const need = new Float32Array(n)
    for (let i = 0; i < n; i++) need[i] = Math.min(1, ceil / Math.max(Math.abs(L[i]), Math.abs(R[i]), 1e-9))
    // Sliding-window minimum over [i, i + la] (monotonic deque).
    const win = new Float32Array(n)
    const dq = new Int32Array(n + 1)
    let head = 0, tail = 0
    for (let j = 0; j < n + la; j++) {
      if (j < n) {
        while (tail > head && need[dq[tail - 1]] >= need[j]) tail--
        dq[tail++] = j
      }
      const i = j - la
      if (i >= 0) {
        while (dq[head] < i) head++
        win[i] = need[dq[head]]
      }
    }
    const rel = 1 - Math.exp(-1 / (0.08 * SR))
    let g = 1
    for (let i = 0; i < n; i++) {
      g = win[i] < g ? win[i] : g + (1 - g) * rel
      L[i] = Math.max(-ceil, Math.min(ceil, L[i] * g))
      R[i] = Math.max(-ceil, Math.min(ceil, R[i] * g))
    }
  }
  /** AAC plays everywhere; Opus (in MP4) is the fallback where the browser has no AAC encoder. */
  async function pickAudio() {
    if (typeof AudioEncoder === 'undefined') return null
    for (const [codec, mux] of [['mp4a.40.2', 'aac'], ['opus', 'opus']]) {
      const config = { codec, sampleRate: SR, numberOfChannels: 2, bitrate: 192000 }
      try { if ((await AudioEncoder.isConfigSupported(config)).supported) return { codec, mux, config } } catch {}
    }
    return null
  }
  window.__enc = {
    /** Decode the sound files (base64); returns each one's length in seconds, or an error. */
    async decode(files) {
      const ctx = new OfflineAudioContext(2, SR, SR)
      const out = []
      for (const b64 of files) {
        try {
          const buf = await ctx.decodeAudioData(b64bytes(b64).buffer)
          decoded.push(buf)
          out.push({ seconds: buf.duration })
        } catch (e) {
          decoded.push(null)
          out.push({ error: String((e && e.message) || e || 'cannot decode') })
        }
      }
      return out
    },
    async init(w, h, f, bitrate, withAudio) {
      if (typeof VideoEncoder === 'undefined') return null
      fps = f
      const audio = withAudio ? await pickAudio() : null
      audioCodec = audio
      const lv = avcLevel(w, h, f)
      const options = [
        ['avc1.6400' + lv, 'avc'], ['avc1.4d00' + lv, 'avc'], ['avc1.42e0' + lv, 'avc'],
        ['vp09.00.51.08', 'vp9'], ['vp09.00.41.08', 'vp9'], ['av01.0.08M.08', 'av1'],
      ]
      for (const [codec, mux] of options) {
        const config = { codec, width: w, height: h, bitrate, framerate: f, latencyMode: 'quality', bitrateMode: 'variable' }
        if (mux === 'avc') config.avc = { format: 'avc' }
        let ok = false
        try { ok = (await VideoEncoder.isConfigSupported(config)).supported } catch {}
        if (!ok) continue
        muxer = new Mp4Muxer.Muxer({
          target: new Mp4Muxer.ArrayBufferTarget(),
          video: { codec: mux, width: w, height: h, frameRate: f },
          ...(audio ? { audio: { codec: audio.mux, numberOfChannels: 2, sampleRate: SR } } : {}),
          fastStart: 'in-memory',
          firstTimestampBehavior: 'offset',
        })
        encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { failure = e } })
        encoder.configure(config)
        return { video: codec, audio: audio ? audio.codec : null, audioWanted: !!withAudio }
      }
      return null
    },
    /**
     * Mix the tracks into one stereo track of the video's length and encode it:
     * volume, trim, length, loop, fades, music ducked under the voice, and a
     * limiter on the master so nothing clips. Returns levels and a waveform.
     */
    async mix(tracks, duration, target) {
      const len = Math.max(1, Math.ceil(duration * SR))
      const ctx = new OfflineAudioContext(2, len, SR)
      const limiter = ctx.destination // mastering happens below, on the samples

      // When the voice speaks (merged, with a little room around it).
      const voice = tracks.filter((t) => t.kind === 'voice' && decoded[t.index]).map((t) => [t.start, t.end]).sort((a, b) => a[0] - b[0])
      const spans = []
      for (const [a, b] of voice) {
        const last = spans[spans.length - 1]
        if (last && a - last[1] < 0.8) last[1] = Math.max(last[1], b)
        else spans.push([a, b])
      }

      for (const t of tracks) {
        const buf = decoded[t.index]
        if (!buf || t.end <= t.start) continue
        const src = ctx.createBufferSource()
        src.buffer = buf
        if (t.loop) { src.loop = true; src.loopStart = 0; src.loopEnd = buf.duration }
        const vol = ctx.createGain()
        vol.gain.value = t.volume
        const fade = ctx.createGain()
        const playLen = t.end - t.start
        const fi = Math.min(t.fadeIn, playLen / 2)
        const fo = Math.min(t.fadeOut, playLen / 2)
        fade.gain.setValueAtTime(fi > 0 ? 0 : 1, t.start)
        if (fi > 0) fade.gain.linearRampToValueAtTime(1, t.start + fi)
        if (fo > 0) {
          fade.gain.setValueAtTime(1, t.end - fo)
          fade.gain.linearRampToValueAtTime(0, t.end)
        }
        const duck = ctx.createGain()
        duck.gain.setValueAtTime(1, 0)
        if (t.kind !== 'voice' && t.duck < 1) {
          for (const [a, b] of spans) {
            const down = Math.max(0, a - 0.25)
            duck.gain.setValueAtTime(1, down)
            duck.gain.linearRampToValueAtTime(t.duck, a)
            duck.gain.setValueAtTime(t.duck, b)
            duck.gain.linearRampToValueAtTime(1, b + 0.4)
          }
        }
        src.connect(vol).connect(fade).connect(duck).connect(limiter)
        src.start(t.start, Math.min(t.trim, Math.max(0, buf.duration - 0.01)), t.loop ? playLen : Math.min(playLen, buf.duration - t.trim))
      }
      const mixed = await ctx.startRendering()

      // Master: bring the mix to the target loudness (LUFS), peaks held under -1 dB.
      const L = mixed.getChannelData(0)
      const R = mixed.getChannelData(1)
      const before = lufs(L, R)
      let gainDb = 0
      let after = before
      if (Number.isFinite(before)) {
        for (let round = 0; round < 4; round++) {
          const step = target - after
          if (Math.abs(step) < 0.2) break
          gainDb += step
          const g = Math.pow(10, step / 20)
          for (let i = 0; i < len; i++) { L[i] *= g; R[i] *= g }
          limit(L, R, Math.pow(10, -1.2 / 20))
          after = lufs(L, R)
        }
      }

      // Levels and a waveform for the timeline picture.
      let peak = 0
      let sum = 0
      const bins = 1200
      const wave = new Array(bins).fill(0)
      for (let i = 0; i < len; i++) {
        const v = Math.max(Math.abs(L[i]), Math.abs(R[i]))
        if (v > peak) peak = v
        sum += L[i] * L[i] + R[i] * R[i]
        const b = Math.floor((i / len) * bins)
        if (v > wave[b]) wave[b] = v
      }

      if (audioCodec) {
        const aenc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (e) => { failure = e } })
        aenc.configure(audioCodec.config)
        const step = 4800
        for (let i = 0; i < len; i += step) {
          const n = Math.min(step, len - i)
          const planes = new Float32Array(n * 2)
          planes.set(L.subarray(i, i + n), 0)
          planes.set(R.subarray(i, i + n), n)
          const data = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / SR) * 1e6), data: planes })
          aenc.encode(data)
          data.close()
          while (aenc.encodeQueueSize > 20) await new Promise((r) => setTimeout(r, 2))
        }
        await aenc.flush()
        aenc.close()
      }
      return { peak, rms: Math.sqrt(sum / (len * 2)), wave, loudness: after, before, gainDb }
    },
    async add(b64, i) {
      if (failure) throw failure
      const bmp = await createImageBitmap(new Blob([b64bytes(b64)], { type: 'image/jpeg' }))
      const frame = new VideoFrame(bmp, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) })
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 })
      frame.close()
      bmp.close()
      while (encoder.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4))
    },
    async finish() {
      await encoder.flush()
      if (failure) throw failure
      muxer.finalize()
      const buf = new Uint8Array(muxer.target.buffer)
      let s = ''
      for (let k = 0; k < buf.length; k += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(k, k + 0x8000))
      return btoa(s)
    },
  }
})()`

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function readMeta(html) {
  const out = {}
  const tag = html.match(/<meta\b[^>]*\bname\s*=\s*["']video["'][^>]*>/i)
  const content = tag?.[0].match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1]
  if (!content) return out
  for (const part of content.split(/[,;]/)) {
    const [k, v] = part.split('=').map((s) => s?.trim())
    if (k && v) out[k.toLowerCase()] = v
  }
  return out
}

/** A package from the project, or from the packaged app's server folder. */
function resolveDep(id) {
  const bases = [
    here,
    process.cwd(),
    path.resolve(here, '..', '..', '..', '..', 'server'),
    process.env.HERMIONE_SERVER_DIR,
  ].filter(Boolean)
  for (const base of bases) {
    try {
      return require.resolve(id, { paths: [base] })
    } catch {
      /* next */
    }
  }
  fail(`missing package ${id} — run the install for Hermione again`)
}

/** Chrome or Edge on this machine (H.264 included), else a Playwright Chromium. */
function findChrome() {
  const local = process.env.LOCALAPPDATA || ''
  const pf = process.env.PROGRAMFILES || 'C:\\Program Files'
  const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'
  const candidates = [
    process.env.CHROME_PATH,
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/microsoft-edge',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    ...playwrightBrowsers(),
  ]
  return candidates.find((p) => p && isFile(p)) ?? ''
}

function playwrightBrowsers() {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'ms-playwright'),
  ].filter(Boolean)
  const out = []
  for (const root of roots) {
    let dirs = []
    try {
      dirs = readdirSync(root).sort().reverse()
    } catch {
      continue
    }
    for (const d of dirs) {
      const dir = path.join(root, d)
      if (d.startsWith('chromium-')) {
        out.push(
          path.join(dir, 'chrome-linux', 'chrome'),
          path.join(dir, 'chrome-linux64', 'chrome'),
          path.join(dir, 'chrome-win', 'chrome.exe'),
          path.join(dir, 'chrome-win64', 'chrome.exe'),
          path.join(dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        )
      } else if (d.startsWith('chromium_headless_shell-')) {
        for (const plat of ['linux64', 'linux', 'win64', 'mac-arm64', 'mac-x64']) {
          out.push(
            path.join(dir, `chrome-headless-shell-${plat}`, 'chrome-headless-shell'),
            path.join(dir, `chrome-headless-shell-${plat}`, 'chrome-headless-shell.exe'),
          )
        }
      }
    }
  }
  return out
}

function isFile(p) {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

function round(v) {
  return Math.round(v * 100) / 100
}

function fail(message) {
  console.log(JSON.stringify({ error: message }, null, 2))
  process.exit(1)
}

/* Run last, so the in-page scripts above are defined. */
await main()

async function main() {
  browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: [
      '--hide-scrollbars',
      '--mute-audio',
      '--force-color-profile=srgb',
      '--autoplay-policy=no-user-gesture-required',
    ],
  })

  let report
  try {
    report = await render()
  } catch (err) {
    await browser.close().catch(() => {})
    fail(err?.message ?? String(err))
  }
  await browser.close().catch(() => {})
  console.log(JSON.stringify(report, null, 2))
}
