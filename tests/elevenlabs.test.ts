import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// Own config dir: never touch the real .hermione (or a real key).
const dir = mkdtempSync(path.join(tmpdir(), 'hermione-eleven-'))
process.env.HERMIONE_CONFIG_DIR = dir
delete process.env.ELEVENLABS_API_KEY

let el: typeof import('@/lib/tts/elevenlabs')
beforeAll(async () => {
  el = await import('@/lib/tts/elevenlabs')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const PCM = new Uint8Array([1, 0, 2, 0, 3, 0, 4, 0])
/** A fake ElevenLabs: subscription usage + streaming speech. Records every call. */
function fakeApi(opts: { used?: number; limit?: number; ttsStatus?: number } = {}) {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(String(url))
      if (String(url).includes('/v1/user/subscription')) {
        return new Response(JSON.stringify({ character_count: opts.used ?? 100, character_limit: opts.limit ?? 10_000, next_character_count_reset_unix: 1_800_000_000 }))
      }
      if (String(url).includes('/v1/text-to-speech/')) {
        if (opts.ttsStatus && opts.ttsStatus !== 200) return new Response('{"detail":"quota"}', { status: opts.ttsStatus })
        return new Response(PCM)
      }
      return new Response('not found', { status: 404 })
    }),
  )
  return calls
}
const readAll = async (s: ReadableStream<Uint8Array>) => new Uint8Array(await new Response(s).arrayBuffer())
const ttsCalls = (calls: string[]) => calls.filter((c) => c.includes('/text-to-speech/')).length

beforeEach(() => {
  el.saveElevenConfig({ apiKey: 'test-key-123456', voiceId: 'voice1', model: 'eleven_flash_v2_5', use: 'summaries', reserve: 300 })
})
afterEach(() => vi.unstubAllGlobals())

describe('which lines ElevenLabs speaks', () => {
  it('summaries and questions by default; thinking lines stay local', () => {
    const cfg = el.loadElevenConfig()
    expect(el.wantsEleven(cfg, 'summary')).toBe(true)
    expect(el.wantsEleven(cfg, 'question')).toBe(true)
    expect(el.wantsEleven(cfg, 'thinking')).toBe(false)
    expect(el.wantsEleven(cfg, 'read')).toBe(false)
    expect(el.wantsEleven({ ...cfg, use: 'all' }, 'thinking')).toBe(true)
    expect(el.wantsEleven({ ...cfg, use: 'off' }, 'summary')).toBe(false)
    expect(el.wantsEleven({ ...cfg, apiKey: undefined }, 'summary')).toBe(false)
    expect(el.wantsEleven({ ...cfg, voiceId: undefined }, 'summary')).toBe(false)
  })
})

describe('budget', () => {
  it('Flash costs half a credit per character', () => {
    expect(el.lineCost(100, 'eleven_flash_v2_5')).toBe(50)
    expect(el.lineCost(100, 'eleven_multilingual_v2')).toBe(100)
  })

  it('keeps the reserve, and allows when usage is unknown', () => {
    expect(el.withinBudget({ used: 9_000, limit: 10_000 }, 500, 300)).toBe(true)
    expect(el.withinBudget({ used: 9_500, limit: 10_000 }, 300, 300)).toBe(false)
    expect(el.withinBudget(null, 500, 300)).toBe(true)
  })

  it('falls back to her local voice (null) when the month is nearly used up', async () => {
    const calls = fakeApi({ used: 9_900, limit: 10_000 })
    el.saveElevenConfig({}) // drop cached usage
    expect(await el.elevenStream('All the tests pass now, sir.', { kind: 'summary', lang: 'en' })).toBeNull()
    expect(ttsCalls(calls)).toBe(0)
  })
})

describe('speaking', () => {
  it('streams PCM at 24 kHz, then serves the same line from the cache for free', async () => {
    const calls = fakeApi()
    el.saveElevenConfig({})
    const first = await el.elevenStream('The build is green, sir.', { kind: 'summary', lang: 'en' })
    expect(first?.sampleRate).toBe(24000)
    expect(first?.cached).toBe(false)
    expect(await readAll(first!.body)).toEqual(PCM)
    expect(calls.some((c) => c.includes('/text-to-speech/voice1/stream?output_format=pcm_24000'))).toBe(true)

    const again = await el.elevenStream('The build is green, sir.', { kind: 'summary', lang: 'en' })
    expect(again?.cached).toBe(true)
    expect(await readAll(again!.body)).toEqual(PCM)
    expect(ttsCalls(calls)).toBe(1)
  })

  it('sends the language hint for Indonesian on Flash', async () => {
    let body: any
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).includes('/text-to-speech/')) {
          body = JSON.parse(String(init?.body))
          return new Response(PCM)
        }
        return new Response(JSON.stringify({ character_count: 0, character_limit: 10_000 }))
      }),
    )
    el.saveElevenConfig({})
    await readAll((await el.elevenStream('Semua tes sudah lulus.', { kind: 'summary', lang: 'id' }))!.body)
    expect(body).toMatchObject({ text: 'Semua tes sudah lulus.', model_id: 'eleven_flash_v2_5', language_code: 'id' })
  })

  it('a rejected request (quota, bad key) falls back instead of failing', async () => {
    fakeApi({ ttsStatus: 402 })
    el.saveElevenConfig({})
    expect(await el.elevenStream('Something new to say.', { kind: 'summary', lang: 'en' })).toBeNull()
  })

  it('thinking lines never reach ElevenLabs under "summaries"', async () => {
    const calls = fakeApi()
    expect(await el.elevenStream('Reading the router now, sir.', { kind: 'thinking', lang: 'en' })).toBeNull()
    expect(calls).toHaveLength(0)
  })
})

describe('settings', () => {
  it('an empty key removes it; the key is kept out of the public view', async () => {
    const { GET } = await import('@/app/api/voice/elevenlabs/route')
    fakeApi()
    const res = await GET(new NextRequest('http://127.0.0.1/api/voice/elevenlabs'))
    const view = await res.json()
    expect(view.keySet).toBe(true)
    expect(view.keyHint).toBe('…3456')
    expect(JSON.stringify(view)).not.toContain('test-key-123456')
    el.saveElevenConfig({ apiKey: '' })
    expect(el.loadElevenConfig().apiKey).toBeUndefined()
  })
})

describe('ElevenLabs-only install (no local voice)', () => {
  it('greetings and Read aloud go to ElevenLabs too; thinking lines stay silent', () => {
    const cfg = el.loadElevenConfig()
    expect(el.wantsEleven(cfg, 'greeting', false)).toBe(true)
    expect(el.wantsEleven(cfg, 'read', false)).toBe(true)
    expect(el.wantsEleven(cfg, 'thinking', false)).toBe(false)
    // With a local voice they stay local.
    expect(el.wantsEleven(cfg, 'greeting', true)).toBe(false)
  })

  it('reports ElevenLabs as her voice when VoxCPM2 is not installed', async () => {
    const { mkdtempSync } = await import('fs')
    process.env.HERMIONE_VOICE_HOME = mkdtempSync(path.join(tmpdir(), 'hermione-novoice-'))
    vi.resetModules()
    const speech = await import('@/lib/tts/speech')
    const status = await speech.speechStatus()
    expect(status.vox.state).toBe('off')
    expect(status.engine).toBe('elevenlabs')
    expect(speech.engineLabel(status.engine!)).toBe('ElevenLabs')
    delete process.env.HERMIONE_VOICE_HOME
  })
})
