import { execFileSync } from 'child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterAll, describe, expect, it } from 'vitest'
import { DOCUMENT_TOOLS } from '@/lib/agent/documents'
import { detectVideo } from '@/lib/agent/videos'
import { parseRange } from '@/lib/http/videoRange'

const dir = mkdtempSync(path.join(tmpdir(), 'hermione-video-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const report = {
  video: 'C:\\work\\videos\\launch-teaser.mp4',
  poster: 'C:\\work\\videos\\launch-teaser-preview\\poster.jpg',
  sheet: 'C:\\work\\videos\\launch-teaser-preview\\sheet.jpg',
  frames: [],
  width: 1920,
  height: 1080,
  fps: 30,
  duration: 12,
  frameCount: 360,
  codec: 'avc1.640028',
  bytes: 2202896,
  warnings: [],
}

describe('motion-video skill', () => {
  it('is a built-in skill and its instructions point at its own folder', async () => {
    const { findSkill, skillBody } = await import('@/lib/capabilities/skills')
    const skill = findSkill('motion-video')
    expect(skill?.source).toBe('builtin')
    const body = skillBody(skill!)
    expect(body).not.toContain('{{SKILL_DIR}}')
    expect(body).toContain(`${skill!.dir.replace(/\\/g, '/')}/make-video.mjs`)
    expect(skill!.files).toEqual(expect.arrayContaining(['GUIDE.md', 'template.html', 'make-video.mjs']))
  })

  it('renders a scene to an MP4 with previews (needs Chrome, Edge or a Playwright Chromium)', (ctx) => {
    const scene = path.join(dir, 'hello.html')
    writeFileSync(
      scene,
      `<!doctype html><meta name="video" content="width=320, height=180, fps=10, duration=1.5">
<style>body{margin:0;background:#111}#b{position:absolute;top:60px;width:60px;height:60px;background:#e7c78d;animation:m 1s linear .2s both}@keyframes m{from{left:0}to{left:260px}}</style>
<div id="b"></div><div id="n" style="color:#fff">0</div>
<script>window.renderFrame=t=>{document.getElementById('n').textContent=t.toFixed(1)}</script>`,
    )
    let out: string
    try {
      out = execFileSync(
        process.execPath,
        [path.join('capabilities', 'skills', 'motion-video', 'make-video.mjs'), scene],
        { encoding: 'utf8', timeout: 120_000 },
      )
    } catch (err: any) {
      const text = String(err?.stdout ?? '')
      if (text.includes('No Chrome or Edge found') || text.includes('no video encoder')) return ctx.skip()
      throw err
    }
    const r = JSON.parse(out)
    expect(r).toMatchObject({ width: 320, height: 180, fps: 10, duration: 1.5, frameCount: 15, warnings: [] })
    expect(r.distinctFrames).toBe(15) // every frame differs: the clock really moves
    const mp4 = readFileSync(r.video)
    expect(mp4.toString('latin1', 4, 8)).toBe('ftyp')
    expect(mp4.toString('latin1', 32, 36)).toBe('moov') // fast start: playable before it's all downloaded
    expect(existsSync(r.sheet) && existsSync(r.poster)).toBe(true)
    expect(r.frames).toHaveLength(8)
    // And the chat picks the report up as a video card.
    expect(detectVideo(out)).toMatchObject({ title: 'hello', video: r.video, width: 320, height: 180, duration: 1.5 })

    const still = JSON.parse(
      execFileSync(
        process.execPath,
        [path.join('capabilities', 'skills', 'motion-video', 'make-video.mjs'), scene, '--still', '0.7'],
        { encoding: 'utf8', timeout: 60_000 },
      ),
    )
    expect(existsSync(still.still)).toBe(true)
    expect(detectVideo(JSON.stringify(still))).toBeNull() // a still is not a video card
  }, 150_000)
})

describe('finished videos are announced to the chat', () => {
  it('reads the make-video report out of a tool result', () => {
    const v = detectVideo(`exit 0\n${JSON.stringify(report, null, 2)}\n`)
    expect(v).toMatchObject({
      title: 'launch-teaser',
      video: report.video,
      poster: report.poster,
      width: 1920,
      height: 1080,
      fps: 30,
      duration: 12,
    })
    expect(DOCUMENT_TOOLS.has('shell_run')).toBe(true)
  })

  it('ignores ordinary output and other reports', () => {
    expect(detectVideo('ls output\nfile.txt')).toBeNull()
    expect(detectVideo('{"video": "clip.mov", "fps": 30}')).toBeNull()
    expect(detectVideo('{"video": "clip.mp4"}')).toBeNull() // not the make-video report
    expect(detectVideo('{"error": "No Chrome or Edge found to render with."}')).toBeNull()
    expect(detectVideo('{ broken json "video"')).toBeNull()
  })
})

describe('video byte ranges', () => {
  it('parses what players ask for', () => {
    expect(parseRange(null, 1000)).toBeNull()
    expect(parseRange('bytes=0-', 1000)).toEqual({ start: 0, end: 999 })
    expect(parseRange('bytes=100-199', 1000)).toEqual({ start: 100, end: 199 })
    expect(parseRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=1000-', 1000)).toBe('invalid')
    expect(parseRange('bytes=5-2', 1000)).toBe('invalid')
    expect(parseRange('items=0-1', 1000)).toBeNull()
  })
})
