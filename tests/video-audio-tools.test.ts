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
  sfx: vi.fn(),
  music: vi.fn(),
}))
vi.mock('@/lib/tts/elevenlabs', () => ({
  loadElevenConfig: () => eleven.cfg,
  wantsEleven: (cfg: Record<string, unknown>) => !!cfg.apiKey && !!cfg.voiceId && cfg.use !== 'off',
  elevenStream: eleven.stream,
  elevenSoundEffect: eleven.sfx,
  elevenMusic: eleven.music,
}))
const vox = vi.hoisted(() => ({ installed: true, speak: vi.fn() }))
vi.mock('@/lib/tts/voxcpm', () => ({
  voxInstalled: () => vox.installed,
  voxSpeak: vox.speak,
  voxHealth: async () => ({ state: 'off' }),
}))

// Static imports are hoisted below vi.mock, so these get the mocks above.
import { musicMake, narrationLine, soundEffect, voiceRecord } from '@/lib/tools/audio'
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
  eleven.sfx.mockReset()
  eleven.music.mockReset()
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

describe('sound_effect and music_make', () => {
  it('write the ElevenLabs MP3', async () => {
    eleven.sfx.mockResolvedValue(Buffer.alloc(32_000)) // 2 s at 128 kbit/s
    const r = await soundEffect.run({ prompt: 'soft whoosh', path: 'sfx/whoosh.mp3', seconds: 2 }, ctx)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('about 2 s')
    expect(eleven.sfx).toHaveBeenCalledWith('soft whoosh', { seconds: 2, loop: false })

    eleven.music.mockResolvedValue(Buffer.alloc(480_000))
    const m = await musicMake.run({ prompt: 'upbeat lo-fi, instrumental', path: 'music.mp3', seconds: 30 }, ctx)
    expect(m.output).toContain('about 30 s')
    expect(musicMake.tier).toBe('confirm') // it spends the operator's music credits
  })

  it('point to the offline kit when ElevenLabs is not set up', async () => {
    eleven.cfg = { model: 'x', use: 'off', reserve: 0 }
    expect((await soundEffect.run({ prompt: 'pop', path: 'p.mp3' }, ctx)).output).toContain('sounds.mjs kit')
    expect((await musicMake.run({ prompt: 'bed', path: 'm.mp3', seconds: 20 }, ctx)).output).toContain('sounds.mjs bed')
    expect(eleven.sfx).not.toHaveBeenCalled()
  })
})
