import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const dir = mkdtempSync(path.join(tmpdir(), 'hermione-audio-tools-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

// Files go where the test says; no real voice, no ElevenLabs calls (no credits spent).
vi.mock('@/lib/agent/paths', () => ({
  resolveAllowed: (p: string) => path.resolve(dir, p),
  displayPath: (p: string) => path.relative(dir, p),
}))
const eleven = vi.hoisted(() => ({
  cfg: {
    apiKey: 'k',
    voiceId: 'v',
    voiceName: 'Aria',
    model: 'eleven_flash_v2_5',
    use: 'summaries',
    reserve: 300,
  } as Record<string, unknown>,
  stream: vi.fn(),
}))
vi.mock('@/lib/tts/elevenlabs', () => ({
  loadElevenConfig: () => eleven.cfg,
  wantsEleven: (cfg: Record<string, unknown>) => !!cfg.apiKey && !!cfg.voiceId && cfg.use !== 'off',
  elevenStream: eleven.stream,
}))
// Downloads: a stand-in for the public internet.
const web = vi.hoisted(() => ({ download: vi.fn() }))
vi.mock('@/lib/http/publicFetch', () => ({ publicFetch: web.download }))
const vox = vi.hoisted(() => ({ installed: true, speak: vi.fn() }))
vi.mock('@/lib/tts/voxcpm', () => ({
  voxInstalled: () => vox.installed,
  voxSpeak: vox.speak,
  voxHealth: async () => ({ state: 'off' }),
}))

// Static imports are hoisted below vi.mock, so these get the mocks above.
import { creditLine, narrationLine, soundFetch, soundSearch, voiceRecord } from '@/lib/tools/audio'
import { pcmToWav } from '@/lib/tts/audio'
const ctx = { sessionId: 's', emit: () => {} }
const pcm = (seconds: number, rate: number) => Buffer.alloc(seconds * rate * 2)

beforeEach(() => {
  eleven.cfg = {
    apiKey: 'k',
    voiceId: 'v',
    voiceName: 'Aria',
    model: 'eleven_flash_v2_5',
    use: 'summaries',
    reserve: 300,
  }
  eleven.stream.mockReset()
  web.download.mockReset()
  vi.unstubAllGlobals()
  vox.installed = true
  vox.speak.mockReset()
})

describe('voice_record', () => {
  it('records in her ElevenLabs voice when that is her speaking voice, and reports the length', async () => {
    eleven.stream.mockResolvedValue({ body: new Response(pcm(2, 24000)).body, sampleRate: 24000, cached: false })
    const r = await voiceRecord.run({ text: 'Meet **Hermione**, your local agent.', path: 'vo/vo-01.wav' }, ctx)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('2 s, ElevenLabs (Aria), en')
    expect(eleven.stream.mock.calls[0][0]).toBe('Meet Hermione, your local agent.')
    expect(readFileSync(path.join(dir, 'vo', 'vo-01.wav')).toString('latin1', 0, 4)).toBe('RIFF')
    expect(vox.speak).not.toHaveBeenCalled()
  })

  it('uses her local VoxCPM2 voice without ElevenLabs, in the language of the text', async () => {
    eleven.cfg = { model: 'x', use: 'summaries', reserve: 0 }
    vox.speak.mockResolvedValue(pcmToWav(pcm(3, 48000), 48000))
    const r = await voiceRecord.run(
      { text: 'Selamat datang di video ini, kita akan membahas cara kerja aplikasi ini.', path: 'vo-02.wav' },
      ctx,
    )
    expect(r.ok).toBe(true)
    expect(r.output).toContain('3 s, VoxCPM2 (local), id')
  })

  it('says so when she has no voice, and refuses wrong paths', async () => {
    eleven.cfg = { model: 'x', use: 'off', reserve: 0 }
    vox.installed = false
    expect((await voiceRecord.run({ text: 'Hello', path: 'a.wav' }, ctx)).output).toContain('no voice set up')
    expect((await voiceRecord.run({ text: 'Hello', path: 'a.mp3' }, ctx)).output).toContain('.wav')
  })

  it('narration keeps names as written (no "sir"), drops Markdown and tags', () => {
    expect(narrationLine('<chuckle> Made for **Serpto** — see `docs`')).toBe('Made for Serpto — see docs')
  })
})

describe('ElevenLabs is for her voice only', () => {
  it('there are no ElevenLabs music or sound-effect tools any more', async () => {
    const { TOOLS } = await import('@/lib/tools/index')
    const names = TOOLS.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['voice_record', 'sound_search', 'sound_fetch']))
    expect(names).not.toContain('music_make')
    expect(names).not.toContain('sound_effect')
    const eleven = await vi.importActual<Record<string, unknown>>('@/lib/tts/elevenlabs')
    expect(eleven.elevenMusic).toBeUndefined()
    expect(eleven.elevenSoundEffect).toBeUndefined()
  })
})

const track = {
  id: '4bbf6b4f-0000-4000-8000-000000000001',
  title: 'Upbeat Corporate',
  creator: 'Soundrider',
  license: 'by',
  license_version: '3.0',
  license_url: 'https://creativecommons.org/licenses/by/3.0/',
  foreign_landing_url: 'https://www.jamendo.com/track/1670486',
  url: 'https://prod-1.storage.jamendo.com/?trackid=1670486&format=mp32',
  duration: 100000,
  source: 'jamendo',
  filetype: 'mp32',
  tags: [{ name: 'corporate' }, { name: 'upbeat' }],
  attribution:
    '"Upbeat Corporate" by Soundrider is licensed under CC BY 3.0. To view a copy of this license, visit https://creativecommons.org/licenses/by/3.0/.',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('sound_search (Openverse)', () => {
  it('asks only for licenses safe in any video, and lists what it found', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(String(url))
      return json({ result_count: 2, results: [track, { ...track, id: 'x2', title: 'Too short', duration: 5000 }] })
    })
    const r = await soundSearch.run({ query: 'upbeat corporate', min_seconds: 20 }, ctx)
    expect(r.ok).toBe(true)
    const q = new URL(calls[0]).searchParams
    expect(q.get('license')).toBe('cc0,pdm,by')
    expect(q.get('category')).toBe('music')
    expect(r.output).toContain(
      `id ${track.id} — "Upbeat Corporate" by Soundrider · 1:40 · CC BY 3.0 · jamendo · corporate, upbeat`,
    )
    expect(r.output).not.toContain('Too short')

    await soundSearch.run({ query: 'door slam', kind: 'sfx', no_credit: true }, ctx)
    const q2 = new URL(calls[1]).searchParams
    expect(q2.get('license')).toBe('cc0,pdm')
    expect(q2.get('category')).toBe('sound_effect')
  })

  it('says what to do when Openverse is down or rate-limited', async () => {
    vi.stubGlobal('fetch', async () => json({}, 429))
    expect((await soundSearch.run({ query: 'x' }, ctx)).output).toMatch(/rate-limiting/)
    vi.stubGlobal('fetch', async () => {
      throw new Error('getaddrinfo ENOTFOUND')
    })
    expect((await soundSearch.run({ query: 'x' }, ctx)).output).toMatch(/score\.mjs/)
  })
})

describe('sound_fetch', () => {
  it('downloads the file with its credit beside it, fixing the extension', async () => {
    vi.stubGlobal('fetch', async () => json(track))
    web.download.mockResolvedValue({
      res: new Response(Buffer.alloc(2048), { headers: { 'content-type': 'audio/mpeg' } }),
    })
    const r = await soundFetch.run({ id: track.id, path: 'videos/promo/music.wav' }, ctx)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('Credit is REQUIRED (CC BY 3.0)')
    const saved = path.join(dir, 'videos', 'promo', 'music.mp3')
    expect(readFileSync(saved).length).toBe(2048)
    const credit = JSON.parse(readFileSync(`${saved}.credit.json`, 'utf8'))
    expect(credit).toMatchObject({ creditRequired: true, license: 'CC BY 3.0', page: track.foreign_landing_url })
    expect(credit.line).toBe('"Upbeat Corporate" by Soundrider is licensed under CC BY 3.0.')
    expect(web.download.mock.calls[0][0]).toBe(track.url)
  })

  it('refuses non-commercial and no-derivatives tracks, and web pages instead of audio', async () => {
    vi.stubGlobal('fetch', async () => json({ ...track, license: 'by-nc' }))
    expect((await soundFetch.run({ id: track.id, path: 'a.mp3' }, ctx)).output).toMatch(/Not usable: .*BY-NC/)
    expect(web.download).not.toHaveBeenCalled()
    vi.stubGlobal('fetch', async () => json(track))
    web.download.mockResolvedValue({ res: new Response('<html>', { headers: { 'content-type': 'text/html' } }) })
    expect((await soundFetch.run({ id: track.id, path: 'b.mp3' }, ctx)).output).toMatch(/web page instead of audio/)
    expect((await soundFetch.run({ id: '../../etc', path: 'b.mp3' }, ctx)).ok).toBe(false)
  })

  it('credit lines read cleanly', () => {
    expect(creditLine({ ...track, attribution: undefined, license: 'cc0' })).toBe(
      '"Upbeat Corporate" by Soundrider is licensed under CC0 (public domain).',
    )
  })
})
