import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { configDir } from '@/lib/agent/providers'
import type { VoiceLang } from './language'

/**
 * ElevenLabs as Hermione's optional cloud voice — one account, inside its plan.
 *
 *  - Only the lines you choose (default: spoken summaries, questions and
 *    permission requests); thinking lines stay on her local voice.
 *  - Budget: before each line the account's real usage is checked
 *    (/v1/user/subscription, cached a few minutes). When the month's
 *    characters run low she falls back to VoxCPM2 until the reset.
 *  - Repeated lines are cached on disk: they cost nothing the second time.
 *  - Streaming PCM (24 kHz), so it plays through the same path as VoxCPM2.
 *
 * The key is stored in .hermione/elevenlabs.json (never in the repo) or read
 * from ELEVENLABS_API_KEY. What she says aloud is sent to ElevenLabs.
 */

const API = 'https://api.elevenlabs.io'
export const ELEVEN_SAMPLE_RATE = 24000

export type ElevenUse = 'off' | 'summaries' | 'all'
/** What kind of line the browser is asking for (decides which engine speaks it). */
export type LineKind = 'summary' | 'question' | 'thinking' | 'read' | 'greeting'

export interface ElevenConfig {
  apiKey?: string
  voiceId?: string
  voiceName?: string
  /** eleven_flash_v2_5: fast, low latency, half the credits. eleven_multilingual_v2: richest. */
  model: string
  use: ElevenUse
  /** Characters to keep in reserve at the end of the month (fallback starts here). */
  reserve: number
}

export const ELEVEN_MODELS = [
  { id: 'eleven_flash_v2_5', label: 'Flash v2.5 — fastest, half the credits' },
  { id: 'eleven_multilingual_v2', label: 'Multilingual v2 — richest delivery' },
] as const

const DEFAULTS: ElevenConfig = { model: 'eleven_flash_v2_5', use: 'summaries', reserve: 300 }

const file = () => path.join(configDir(), 'elevenlabs.json')
const cacheDir = () => path.join(configDir(), 'voice-cache', 'elevenlabs')

export function loadElevenConfig(): ElevenConfig {
  let saved: Partial<ElevenConfig> = {}
  try {
    saved = JSON.parse(readFileSync(file(), 'utf8'))
  } catch {
    /* not set up */
  }
  const cfg = { ...DEFAULTS, ...saved }
  if (!cfg.apiKey && process.env.ELEVENLABS_API_KEY) cfg.apiKey = process.env.ELEVENLABS_API_KEY.trim()
  return cfg
}

export function saveElevenConfig(patch: Partial<ElevenConfig>): ElevenConfig {
  let saved: Partial<ElevenConfig> = {}
  try {
    saved = JSON.parse(readFileSync(file(), 'utf8'))
  } catch {
    /* first save */
  }
  const next = { ...DEFAULTS, ...saved, ...patch }
  if (patch.apiKey === '') delete next.apiKey
  mkdirSync(configDir(), { recursive: true })
  writeFileSync(file(), JSON.stringify(next, null, 2))
  usageCache = null
  return { ...next, apiKey: next.apiKey || (process.env.ELEVENLABS_API_KEY?.trim() ?? undefined) }
}

/**
 * Does this kind of line go to ElevenLabs under the chosen setting?
 * "summaries": summaries and questions. Without a local voice (the
 * ElevenLabs-only install) greetings and Read aloud go too — there is nothing
 * else to speak them; thinking lines stay silent so the month lasts.
 */
export function wantsEleven(cfg: ElevenConfig, kind?: LineKind, localVoice = true): boolean {
  if (!cfg.apiKey || !cfg.voiceId || cfg.use === 'off') return false
  if (cfg.use === 'all') return true
  if (kind === 'summary' || kind === 'question') return true
  return !localVoice && (kind === 'greeting' || kind === 'read')
}

/* ------------------------------------------------------------------ */
/* Usage / budget                                                      */
/* ------------------------------------------------------------------ */

export interface ElevenUsage {
  used: number
  limit: number
  /** Unix seconds when the count resets. */
  resetsAt?: number
  tier?: string
}

let usageCache: { at: number; usage: ElevenUsage } | null = null
const USAGE_TTL_MS = 3 * 60_000

async function headers(key: string) {
  return { 'xi-api-key': key, 'Content-Type': 'application/json' }
}

export async function elevenUsage(cfg = loadElevenConfig(), fresh = false): Promise<ElevenUsage | null> {
  if (!cfg.apiKey) return null
  if (!fresh && usageCache && Date.now() - usageCache.at < USAGE_TTL_MS) return usageCache.usage
  try {
    const r = await fetch(`${API}/v1/user/subscription`, { headers: await headers(cfg.apiKey), signal: AbortSignal.timeout(5000) })
    if (!r.ok) return usageCache?.usage ?? null
    const d = await r.json()
    const usage: ElevenUsage = {
      used: Number(d.character_count) || 0,
      limit: Number(d.character_limit) || 0,
      resetsAt: Number(d.next_character_count_reset_unix) || undefined,
      tier: typeof d.tier === 'string' ? d.tier : undefined,
    }
    usageCache = { at: Date.now(), usage }
    return usage
  } catch {
    return usageCache?.usage ?? null
  }
}

/** Credits a line costs (Flash / Turbo models bill half a credit per character). */
export const lineCost = (chars: number, model: string) => Math.ceil(/flash|turbo/i.test(model) ? chars / 2 : chars)

/** Enough left this month for this line (keeping the reserve)? Unknown usage → yes; the API will say no. */
export function withinBudget(usage: ElevenUsage | null, cost: number, reserve: number): boolean {
  if (!usage || !usage.limit) return true
  return usage.used + cost <= usage.limit - reserve
}

/** Count a spent line locally until the next usage refresh. */
function spend(cost: number) {
  if (usageCache) usageCache.usage = { ...usageCache.usage, used: usageCache.usage.used + cost }
}

/* ------------------------------------------------------------------ */
/* Speech                                                              */
/* ------------------------------------------------------------------ */

const cacheFile = (cfg: ElevenConfig, line: string, lang: VoiceLang) =>
  path.join(cacheDir(), `${createHash('sha256').update(`${cfg.voiceId}|${cfg.model}|${lang}|${line}`).digest('hex').slice(0, 32)}.pcm`)

/**
 * The line as streamed 16-bit mono PCM at 24 kHz, or null when ElevenLabs
 * shouldn't or can't speak it (not chosen for this kind, over budget, error):
 * the caller then uses her local voice.
 */
export async function elevenStream(
  line: string,
  opts: { kind?: LineKind; lang: VoiceLang; signal?: AbortSignal; cfg?: ElevenConfig; localVoice?: boolean },
): Promise<{ body: ReadableStream<Uint8Array>; sampleRate: number; cached: boolean } | null> {
  const cfg = opts.cfg ?? loadElevenConfig()
  if (!wantsEleven(cfg, opts.kind, opts.localVoice ?? true)) return null

  // Said before: free.
  const cached = cacheFile(cfg, line, opts.lang)
  if (existsSync(cached)) {
    const pcm = readFileSync(cached)
    return {
      body: new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array(pcm))
          c.close()
        },
      }),
      sampleRate: ELEVEN_SAMPLE_RATE,
      cached: true,
    }
  }

  const cost = lineCost(line.length, cfg.model)
  if (!withinBudget(await elevenUsage(cfg), cost, cfg.reserve)) return null

  let res: Response
  try {
    res = await fetch(`${API}/v1/text-to-speech/${encodeURIComponent(cfg.voiceId!)}/stream?output_format=pcm_${ELEVEN_SAMPLE_RATE}`, {
      method: 'POST',
      headers: await headers(cfg.apiKey!),
      body: JSON.stringify({
        text: line,
        model_id: cfg.model,
        // Flash v2.5 takes a language hint; it keeps Indonesian lines Indonesian.
        ...(/flash|turbo/i.test(cfg.model) ? { language_code: opts.lang } : {}),
        voice_settings: { stability: 0.5, similarity_boost: 0.8 },
      }),
      signal: opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
    })
  } catch {
    return null
  }
  if (!res.ok || !res.body) {
    // 401 bad key, 402/429 quota or rate limit: refresh usage so the budget check sees it.
    if (res.status === 401 || res.status === 402 || res.status === 429) usageCache = null
    return null
  }
  spend(cost)

  // Pass the audio through as it arrives, and keep a copy for the cache.
  const parts: Uint8Array[] = []
  const reader = res.body.getReader()
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      const { value, done } = await reader.read()
      if (done) {
        try {
          mkdirSync(cacheDir(), { recursive: true })
          writeFileSync(cached, Buffer.concat(parts))
        } catch {
          /* cache is optional */
        }
        c.close()
        return
      }
      parts.push(value)
      c.enqueue(value)
    },
    cancel(reason) {
      void reader.cancel(reason)
    },
  })
  return { body, sampleRate: ELEVEN_SAMPLE_RATE, cached: false }
}

/** The account's voices, for the settings picker. */
export async function elevenVoices(cfg = loadElevenConfig()): Promise<{ id: string; name: string; category?: string; preview?: string }[]> {
  if (!cfg.apiKey) return []
  const r = await fetch(`${API}/v1/voices`, { headers: await headers(cfg.apiKey), signal: AbortSignal.timeout(8000) })
  if (r.status === 401) throw new Error('ElevenLabs rejected the API key')
  if (!r.ok) throw new Error(`ElevenLabs voices failed (${r.status})`)
  const d = await r.json()
  return (Array.isArray(d?.voices) ? d.voices : []).map((v: any) => ({
    id: String(v.voice_id),
    name: String(v.name),
    category: v.category ? String(v.category) : undefined,
    preview: typeof v.preview_url === 'string' ? v.preview_url : undefined,
  }))
}

/* ------------------------------------------------------------------ */
/* Sound effects and music (for her videos)                            */
/* ------------------------------------------------------------------ */

/** Why an ElevenLabs request failed, in words she can pass on. */
async function failure(r: Response, what: string): Promise<Error> {
  let detail = ''
  try {
    const d = await r.json()
    detail = typeof d?.detail === 'string' ? d.detail : (d?.detail?.message ?? d?.detail?.status ?? '')
  } catch {
    /* no body */
  }
  if (r.status === 401) return new Error(`ElevenLabs rejected the API key${detail ? `: ${detail}` : ''}`)
  if (r.status === 402 || r.status === 403)
    return new Error(`ElevenLabs refused the ${what} (${r.status}${detail ? `: ${detail}` : ''}) — the plan may not include it, or the credits ran out`)
  if (r.status === 429) return new Error(`ElevenLabs is rate-limiting or out of quota${detail ? `: ${detail}` : ''}`)
  return new Error(`ElevenLabs ${what} failed (${r.status}${detail ? `: ${detail}` : ''})`)
}

/**
 * A sound effect from a text prompt (ElevenLabs text-to-sound) as MP3 bytes.
 * `seconds` 0.5–30, or let ElevenLabs pick the length.
 */
export async function elevenSoundEffect(
  prompt: string,
  opts: { seconds?: number; loop?: boolean; influence?: number; cfg?: ElevenConfig; signal?: AbortSignal } = {},
): Promise<Buffer> {
  const cfg = opts.cfg ?? loadElevenConfig()
  if (!cfg.apiKey) throw new Error('ElevenLabs is not set up (no API key)')
  const body: Record<string, unknown> = { text: prompt, prompt_influence: opts.influence ?? 0.4 }
  if (opts.seconds) body.duration_seconds = Math.min(30, Math.max(0.5, opts.seconds))
  if (opts.loop) body.loop = true
  const r = await fetch(`${API}/v1/sound-generation?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: await headers(cfg.apiKey),
    body: JSON.stringify(body),
    signal: opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000),
  })
  if (!r.ok) throw await failure(r, 'sound effect')
  usageCache = null // credits changed
  return Buffer.from(await r.arrayBuffer())
}

/** A piece of music from a text prompt (ElevenLabs Music) as MP3 bytes. `seconds` 10–300. */
export async function elevenMusic(prompt: string, opts: { seconds: number; cfg?: ElevenConfig; signal?: AbortSignal }): Promise<Buffer> {
  const cfg = opts.cfg ?? loadElevenConfig()
  if (!cfg.apiKey) throw new Error('ElevenLabs is not set up (no API key)')
  const r = await fetch(`${API}/v1/music?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: await headers(cfg.apiKey),
    body: JSON.stringify({ prompt, music_length_ms: Math.round(Math.min(300, Math.max(10, opts.seconds)) * 1000) }),
    signal: opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(300_000)]) : AbortSignal.timeout(300_000),
  })
  if (!r.ok) throw await failure(r, 'music')
  usageCache = null
  return Buffer.from(await r.arrayBuffer())
}
