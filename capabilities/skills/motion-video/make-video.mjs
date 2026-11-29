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

  if (!Number.isFinite(duration)) {
    const auto = await page.evaluate(() => window.__hv.autoDuration())
    if (auto > 0) {
      duration = Math.round((auto + 0.5) * 100) / 100 // half a second of hold at the end
      warnings.push(
        `no duration set — used ${duration} s from the CSS animations (set duration= in <meta name="video">)`,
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

  // The encoder lives in its own page (a secure file:// one, so WebCodecs is there).
  const encPage = await ctx.newPage()
  const encHtml = path.join(os.tmpdir(), `hermione-encoder-${process.pid}.html`)
  writeFileSync(encHtml, '<!doctype html><title>encoder</title>')
  await encPage.goto(pathToFileURL(encHtml).href)
  rmSync(encHtml, { force: true })
  await encPage.addScriptTag({ path: muxerScript })
  await encPage.addScriptTag({ content: ENCODER })
  const bitrate = Math.round(clamp(bitrateMbps ? bitrateMbps * 1e6 : width * height * fps * 0.12, 1e6, 50e6))
  const codec = await encPage.evaluate(([w, h, f, b]) => window.__enc.init(w, h, f, b), [width, height, fps, bitrate])
  if (!codec) {
    throw new Error(
      `this browser (${chromePath}) has no video encoder (WebCodecs H.264/VP9/AV1). Use Google Chrome or Microsoft Edge (set CHROME_PATH).`,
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

  for (const e of [...errors].slice(0, 10)) warnings.push(e)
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
    bytes: bytes.length,
    renderSeconds: round((Date.now() - started) / 1000),
    browser: chromePath,
    warnings,
  }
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
  function avcLevel(w, h, f) {
    const mbs = Math.ceil(w / 16) * Math.ceil(h / 16)
    const levels = [[3600, 108000, '1f'], [8192, 245760, '28'], [8704, 522240, '2a'], [22080, 589824, '32'], [36864, 983040, '33'], [36864, 2073600, '34'], [139264, 4177920, '3c'], [139264, 8355840, '3d'], [139264, 16711680, '3e']]
    const hit = levels.find(([max, rate]) => mbs <= max && mbs * f <= rate)
    return (hit || levels[levels.length - 1])[2]
  }
  window.__enc = {
    async init(w, h, f, bitrate) {
      if (typeof VideoEncoder === 'undefined') return null
      fps = f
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
        muxer = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: mux, width: w, height: h, frameRate: f }, fastStart: 'in-memory' })
        encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { failure = e } })
        encoder.configure(config)
        return codec
      }
      return null
    },
    async add(b64, i) {
      if (failure) throw failure
      const bin = atob(b64)
      const bytes = new Uint8Array(bin.length)
      for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k)
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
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
