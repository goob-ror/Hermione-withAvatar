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

describe('motion-video sound', () => {
  const sounds = path.join('capabilities', 'skills', 'motion-video', 'sounds.mjs')
  const wavInfo = (file: string) => {
    const b = readFileSync(file)
    return {
      riff: b.toString('latin1', 0, 4),
      rate: b.readUInt32LE(24),
      channels: b.readUInt16LE(22),
      seconds: b.readUInt32LE(40) / (b.readUInt32LE(24) * 4),
    }
  }

  it('the offline kit writes every effect as a stereo 48 kHz WAV', () => {
    const r = JSON.parse(execFileSync(process.execPath, [sounds, 'kit', path.join(dir, 'sfx')], { encoding: 'utf8' }))
    expect(r.files.map((f: { name: string }) => f.name)).toEqual(
      expect.arrayContaining(['whoosh', 'pop', 'riser', 'impact', 'tick', 'ding']),
    )
    for (const f of r.files) expect(wavInfo(f.file)).toMatchObject({ riff: 'RIFF', rate: 48000, channels: 2 })
  })

  const scoreJs = path.join('capabilities', 'skills', 'motion-video', 'score.mjs')
  const compose = (file: string, score: object) => {
    writeFileSync(file, JSON.stringify(score))
    return JSON.parse(execFileSync(process.execPath, [scoreJs, file], { encoding: 'utf8', timeout: 60_000 }))
  }

  it('composes a score to the exact length, with the timing the visuals sync to', () => {
    const r = compose(path.join(dir, 'promo.json'), {
      preset: 'hype',
      bpm: 140,
      length: 12,
      end: 'stop',
      sections: [
        { name: 'intro', bars: 1, chords: 'Am', play: ['pad'] },
        { name: 'build', bars: 1, chords: 'F', play: ['pad', 'hats'], build: true },
        { name: 'drop', bars: 4, chords: 'Am F C G', play: ['pad', 'bass', 'arp', 'drums', 'lead'] },
      ],
      hits: [{ bar: 2, sound: 'impact' }],
    })
    expect(r.warnings).toEqual([])
    expect(r.seconds).toBe(12)
    // 6 bars in 10 s (12 s minus the 2 s ending) → 144 bpm, a bar every 1.667 s.
    expect(r.bpm).toBe(144)
    expect(wavInfo(r.music)).toMatchObject({ riff: 'RIFF', rate: 48000, channels: 2, seconds: 12 })
    expect(r.drops).toEqual([3.333]) // the section after the build
    const times = readFileSync(r.times, 'utf8')
    expect(times).toMatch(/^\/\/.*\nwindow\.SCORE = \{/)
    const SCORE = JSON.parse(times.slice(times.indexOf('{')))
    expect(SCORE.bars.slice(0, 3)).toEqual([0, 1.667, 3.333])
    expect(SCORE.kicks.length).toBeGreaterThanOrEqual(16) // four on the floor through the drop
    expect(SCORE.sections.map((x: { name: string }) => x.name)).toEqual(['intro', 'build', 'drop'])
    expect(SCORE.hits).toEqual([{ sound: 'impact', at: 3.333 }])
  })

  it('every preset renders, and mistakes in the score come back as warnings', () => {
    for (const preset of ['calm', 'corporate', 'hype', 'cinematic', 'lofi']) {
      const r = compose(path.join(dir, `${preset}.json`), { preset, sections: [{ bars: 2, chords: 'Cmaj7 Am7' }] })
      expect(r.warnings).toEqual([])
      expect(wavInfo(r.music).seconds).toBeGreaterThan(2)
    }
    const bad = compose(path.join(dir, 'bad.json'), {
      preset: 'disco',
      sections: [{ bars: 2, chords: 'Cmaj7 Hm', play: ['pad', 'kazoo', 'lead'], melody: 'E5:1 X9:1' }],
      hits: [{ at: 1, sound: 'airhorn' }],
    })
    expect(bad.warnings.join('\n')).toMatch(/unknown preset "disco"/)
    expect(bad.warnings.join('\n')).toMatch(/unknown chord "Hm"/)
    expect(bad.warnings.join('\n')).toMatch(/unknown instrument "kazoo"/)
    expect(bad.warnings.join('\n')).toMatch(/melody note "X9"/)
    expect(bad.warnings.join('\n')).toMatch(/unknown hit sound "airhorn"/)
  })

  it('reads chord symbols', async () => {
    const { parseChord } = await import('../capabilities/skills/motion-video/score.mjs')
    expect(parseChord('Am9')).toMatchObject({ root: 9, intervals: [0, 3, 7, 10, 14] })
    expect(parseChord('F#m7b5')).toMatchObject({ root: 6, intervals: [0, 3, 6, 10] })
    expect(parseChord('C/E')).toMatchObject({ root: 0, bass: 4 })
    expect(parseChord('Bb')).toMatchObject({ root: 10 })
    expect(parseChord('H7')).toBeNull()
  })

  it('mixes <audio> tracks into the MP4 and draws the sound timeline (needs a browser)', (ctx) => {
    execFileSync(process.execPath, [sounds, 'kit', path.join(dir, 'snd', 'sfx')])
    compose(path.join(dir, 'snd', 'music.json'), {
      preset: 'corporate',
      bpm: 120,
      end: 'fade',
      sections: [{ bars: 2, chords: 'C G' }],
    })
    // An open-license file with its credit, as sound_fetch leaves it.
    writeFileSync(
      path.join(dir, 'snd', 'sfx', 'pop.wav.credit.json'),
      JSON.stringify({
        line: '"Pop" by Someone is licensed under CC BY 4.0.',
        license: 'CC BY 4.0',
        creditRequired: true,
      }),
    )
    const scene = path.join(dir, 'snd', 'with-sound.html')
    writeFileSync(
      scene,
      `<!doctype html><meta name="video" content="width=320, height=180, fps=10">
<style>body{margin:0;background:#111}h1{color:#fff;animation:f .5s .3s both}@keyframes f{from{opacity:0}}</style><h1>Hi</h1>
<audio data-track="music" src="music.wav" data-volume="0.5" data-loop></audio>
<audio data-track="voice" src="sfx/riser.wav" data-start="0.5"></audio>
<audio data-track="sfx" src="sfx/pop.wav" data-start="0.3"></audio>`,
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
    // No duration set: the video is as long as the voice (riser, 2 s from 0.5 s) + 0.5 s.
    expect(r.duration).toBe(3)
    expect(r.audio.codec).toMatch(/mp4a|opus/)
    expect(r.audio.tracks.map((t: { kind: string }) => t.kind)).toEqual(['music', 'voice', 'sfx'])
    expect(r.audio.tracks[0]).toMatchObject({ start: 0, end: 3, loop: true })
    // Mastered: -14 LUFS (within a dB on this short, peaky mix), peaks under -1 dB.
    expect(Math.abs(r.audio.loudness - -14)).toBeLessThanOrEqual(1)
    expect(r.audio.peakDb).toBeLessThanOrEqual(-1)
    expect(r.credits).toEqual([
      expect.objectContaining({ line: '"Pop" by Someone is licensed under CC BY 4.0.', required: true }),
    ])
    expect(readFileSync(r.creditsFile, 'utf8')).toContain('CC BY 4.0')
    expect(existsSync(r.soundTimeline)).toBe(true)
    expect(r.warnings.filter((w: string) => !w.startsWith('no duration set'))).toEqual([])
    const mp4 = readFileSync(r.video).toString('latin1')
    expect(mp4).toContain('soun') // an audio track
    expect(detectVideo(out)).toMatchObject({ sound: true, credits: ['"Pop" by Someone is licensed under CC BY 4.0.'] })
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
      sound: false,
      credits: [],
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
