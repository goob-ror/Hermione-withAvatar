import fs from 'fs'
import path from 'path'
import type { ToolDef, ToolResult } from '@/lib/agent/types'
import { displayPath, resolveAllowed } from '@/lib/agent/paths'
import { cleanForSpeech, pcmToWav } from '@/lib/tts/audio'
import { publicFetch } from '@/lib/http/publicFetch'
import { elevenStream, loadElevenConfig, wantsEleven } from '@/lib/tts/elevenlabs'
import { sanitizeTags, stripTags } from '@/lib/tts/expression'
import { isIndonesian, type VoiceLang } from '@/lib/tts/language'
import { readWav } from '@/lib/tts/speech'
import { voxHealth, voxInstalled, voxSpeak } from '@/lib/tts/voxcpm'

/**
 * Sound for her videos (motion-video skill): her own voice as narration
 * (voice_record — ElevenLabs is used for her voice only), and open-license
 * music and sound effects from Openverse (sound_search / sound_fetch). Music is
 * otherwise composed by the skill's score.mjs and effects come from its offline
 * kit. Each writes an audio file the video page places with <audio data-track=…>.
 */

const MAX_VOICE_CHARS = 1500

/** Where the file goes: inside the folders she may write, with the right extension. */
function target(p: unknown, ext: string[]): string {
  const raw = String(p ?? '').trim()
  if (!raw) throw new Error('path is required')
  if (!ext.includes(path.extname(raw).toLowerCase())) throw new Error(`path must end in ${ext.join(' or ')}`)
  const abs = resolveAllowed(raw, { need: 'write' })
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) throw new Error(`${displayPath(abs)} is a directory`)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  return abs
}

const fail = (err: unknown): ToolResult => ({ ok: false, output: String((err as Error)?.message ?? err) })
const secs = (s: number) => Math.round(s * 100) / 100

/** The narration line as it is sent to the voice: no Markdown, no expression tags. Names stay as written. */
export function narrationLine(text: string): string {
  return stripTags(cleanForSpeech(sanitizeTags(text)))
}

export const voiceRecord: ToolDef = {
  name: 'voice_record',
  description:
    'Record a line of narration in YOUR OWN voice (the voice you speak with: ElevenLabs when set up, else your local VoxCPM2 voice) to a .wav file, for a video voiceover. ' +
    'One call per line/scene, so each can be placed on the video timeline; the result gives the exact length in seconds — record the voiceover BEFORE timing the scenes. ' +
    'Write the text exactly as it should be said (numbers and abbreviations spelled the way they are spoken).',
  group: 'shell',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: `What to say (≤ ${MAX_VOICE_CHARS} characters)` },
      path: { type: 'string', description: 'The .wav file to write, e.g. videos/launch/vo-01.wav' },
      lang: { type: 'string', enum: ['en', 'id'], description: 'Language (default: detected from the text)' },
    },
    required: ['text', 'path'],
  },
  async run(args) {
    let abs: string
    try {
      abs = target(args.path, ['.wav'])
    } catch (err) {
      return fail(err)
    }
    const line = narrationLine(String(args.text ?? ''))
    if (!line) return { ok: false, output: 'text is empty' }
    if (line.length > MAX_VOICE_CHARS)
      return {
        ok: false,
        output: `text is too long (${line.length} characters, at most ${MAX_VOICE_CHARS}) — split it into lines`,
      }
    const lang: VoiceLang = args.lang === 'id' || args.lang === 'en' ? args.lang : isIndonesian(line) ? 'id' : 'en'

    let wav: Buffer | null = null
    let engine = ''
    const cfg = loadElevenConfig()
    const local = voxInstalled()
    try {
      // Her speaking voice: ElevenLabs when it speaks her answers (or is her only voice).
      if (wantsEleven(cfg, 'summary', local)) {
        const cloud = await elevenStream(line, { kind: 'summary', lang, cfg, localVoice: local })
        if (cloud) {
          const pcm = Buffer.from(await new Response(cloud.body).arrayBuffer())
          if (pcm.length) {
            wav = pcmToWav(pcm, cloud.sampleRate)
            engine = `ElevenLabs${cfg.voiceName ? ` (${cfg.voiceName})` : ''}`
          }
        }
      }
      if (!wav && local) {
        wav = await voxSpeak(line, { waitMs: 120_000, lang })
        if (wav) engine = 'VoxCPM2 (local)'
      }
    } catch (err) {
      return fail(err)
    }
    if (!wav) {
      const h = local ? await voxHealth() : null
      return {
        ok: false,
        output: local
          ? `Your voice isn't available right now (VoxCPM2 ${h?.state ?? 'off'}${h?.error ? `: ${h.error}` : ''}). Say so, and make the video without narration or with on-screen text.`
          : 'You have no voice set up (no local VoxCPM2 and no ElevenLabs voice). Say so, and make the video without narration or with on-screen text.',
      }
    }
    fs.writeFileSync(abs, wav)
    const { pcm, rate, channels, bits } = readWav(wav)
    const seconds = pcm.length / (rate * channels * (bits / 8))
    return {
      ok: true,
      output: `Recorded ${displayPath(abs)} — ${secs(seconds)} s, ${engine}, ${lang}.\nSaid: "${line}"`,
    }
  },
}

/* ------------------------------------------------------------------ */
/* Open-license music and sound effects (Openverse)                    */
/* ------------------------------------------------------------------ */

const OPENVERSE = 'https://api.openverse.org/v1/audio/'
const UA = { 'User-Agent': 'Hermione/0.6 (local assistant; motion-video)', Accept: 'application/json' }
/** Free to use in a video, commercially, with credit at most. Never NC (non-commercial) or ND (no derivatives). */
const SAFE = ['cc0', 'pdm', 'by']
const MAX_DOWNLOAD = 40 * 1024 * 1024

export interface OpenverseAudio {
  id: string
  title?: string
  creator?: string
  license: string
  license_version?: string
  license_url?: string
  foreign_landing_url?: string
  url?: string
  duration?: number | null
  source?: string
  filetype?: string | null
  tags?: { name: string }[]
  attribution?: string
}

const LICENSE_NAME: Record<string, string> = {
  cc0: 'CC0 (public domain)',
  pdm: 'Public Domain',
  by: 'CC BY',
  'by-sa': 'CC BY-SA',
}
const licenseText = (a: OpenverseAudio) =>
  `${LICENSE_NAME[a.license] ?? a.license.toUpperCase()}${a.license_version && !['cc0', 'pdm'].includes(a.license) ? ` ${a.license_version}` : ''}`
const mmss = (ms?: number | null) => {
  if (!ms) return '?'
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
/** Credit is required for CC BY / BY-SA; nice for the rest. */
export function creditLine(a: OpenverseAudio): string {
  return (
    a.attribution?.replace(/\s*To view a copy of this license.*$/i, '').trim() ||
    `"${a.title ?? 'Untitled'}" by ${a.creator ?? 'unknown'} is licensed under ${licenseText(a)}.`
  )
}

export const soundSearch: ToolDef = {
  name: 'sound_search',
  description:
    'Search open-license MUSIC tracks or SOUND EFFECTS for a video on Openverse (Jamendo, Freesound, ccMixter, Wikimedia — free, no key). ' +
    'Only licenses that allow use in any video: CC0 and Public Domain (no credit needed) and CC BY (credit required — added to the video automatically). ' +
    'Use descriptive words: genre, mood, instruments ("upbeat acoustic corporate", "cinematic piano emotional", "door slam", "rain on window"). Then sound_fetch the one you pick.',
  group: 'browse',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'What to look for' },
      kind: { type: 'string', enum: ['music', 'sfx'], description: 'music (default) or sfx (sound effects)' },
      min_seconds: { type: 'number', description: 'Shortest length wanted (e.g. the video length for music)' },
      max_seconds: { type: 'number', description: 'Longest length wanted' },
      no_credit: { type: 'boolean', description: 'Only CC0 / Public Domain (nothing to credit)' },
      share_alike: {
        type: 'boolean',
        description: 'Also CC BY-SA (the video then has to be shared under BY-SA too — only if the operator agrees)',
      },
    },
    required: ['query'],
  },
  async run(args) {
    const query = String(args.query ?? '').trim()
    if (!query) return { ok: false, output: 'query is required' }
    const licenses = args.no_credit ? ['cc0', 'pdm'] : [...SAFE, ...(args.share_alike ? ['by-sa'] : [])]
    const q = new URLSearchParams({
      q: query,
      license: licenses.join(','),
      category: args.kind === 'sfx' ? 'sound_effect' : 'music',
      page_size: '20',
      mature: 'false',
    })
    let data: { result_count?: number; results?: OpenverseAudio[] }
    try {
      const r = await fetch(`${OPENVERSE}?${q}`, { headers: UA, signal: AbortSignal.timeout(20_000) })
      if (r.status === 429)
        return {
          ok: false,
          output:
            'Openverse is rate-limiting (too many searches) — wait a minute, or compose the music with score.mjs.',
        }
      if (!r.ok) return { ok: false, output: `Openverse search failed (HTTP ${r.status})` }
      data = await r.json()
    } catch (err) {
      return {
        ok: false,
        output: `Openverse is not reachable: ${(err as Error)?.message ?? err}. Compose the music with score.mjs / use the offline kit instead.`,
      }
    }
    const min = Number(args.min_seconds) || 0
    const max = Number(args.max_seconds) || Infinity
    const hits = (data.results ?? []).filter((a) => {
      const s = (a.duration ?? 0) / 1000
      return licenses.includes(a.license) && (!a.duration || (s >= min && s <= max))
    })
    if (!hits.length)
      return {
        ok: true,
        output: `No ${args.kind === 'sfx' ? 'sound effects' : 'music'} found for "${query}" with those limits — try other words, or compose it (score.mjs).`,
      }
    const lines = hits.slice(0, 12).map((a, k) => {
      const tags = (a.tags ?? [])
        .map((t) => t.name)
        .slice(0, 6)
        .join(', ')
      return `${k + 1}. id ${a.id} — "${a.title ?? 'Untitled'}" by ${a.creator ?? 'unknown'} · ${mmss(a.duration)} · ${licenseText(a)} · ${a.source ?? ''}${tags ? ` · ${tags}` : ''}`
    })
    return {
      ok: true,
      output: `${data.result_count ?? hits.length} found for "${query}" (showing ${lines.length}):\n${lines.join('\n')}\n\nsound_fetch {id, path} downloads one next to your video.`,
    }
  },
}

export const soundFetch: ToolDef = {
  name: 'sound_fetch',
  description:
    'Download a track or effect found with sound_search (by its id) to a file next to your video, plus a .credit.json beside it — the video renderer reads it and writes the credits for you. ' +
    'You cannot listen: pick by title, tags, length and source; prefer tracks whose tags match the mood.',
  group: 'browse',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'The id from sound_search' },
      path: {
        type: 'string',
        description:
          'Where to save it, e.g. videos/launch/music.mp3 (.mp3, .ogg, .wav or .flac — the extension is corrected to the real format)',
      },
    },
    required: ['id', 'path'],
  },
  async run(args) {
    const id = String(args.id ?? '').trim()
    if (!/^[0-9a-f-]{8,}$/i.test(id)) return { ok: false, output: 'id must be an Openverse id from sound_search' }
    let a: OpenverseAudio
    try {
      const r = await fetch(`${OPENVERSE}${id}/`, { headers: UA, signal: AbortSignal.timeout(20_000) })
      if (!r.ok) return { ok: false, output: `Openverse has no audio ${id} (HTTP ${r.status})` }
      a = await r.json()
    } catch (err) {
      return fail(err)
    }
    if (![...SAFE, 'by-sa'].includes(a.license))
      return {
        ok: false,
        output: `Not usable: "${a.title}" is ${a.license.toUpperCase()} (non-commercial or no-derivatives). Pick another.`,
      }
    if (!a.url) return { ok: false, output: 'Openverse lists no file for this one. Pick another.' }

    let abs: string
    try {
      abs = target(args.path, ['.mp3', '.ogg', '.wav', '.flac', '.m4a'])
    } catch (err) {
      return fail(err)
    }
    const ext = a.filetype ? `.${a.filetype.toLowerCase().replace('mpeg', 'mp3').replace('mp32', 'mp3')}` : ''
    if (['.mp3', '.ogg', '.wav', '.flac', '.m4a'].includes(ext) && path.extname(abs).toLowerCase() !== ext)
      abs = abs.slice(0, -path.extname(abs).length) + ext

    let bytes: Buffer
    try {
      const { res } = await publicFetch(a.url, {
        headers: { 'User-Agent': UA['User-Agent'] },
        signal: AbortSignal.timeout(120_000),
      })
      if (!res.ok) return { ok: false, output: `Download failed (HTTP ${res.status}) from ${a.source}. Pick another.` }
      const len = Number(res.headers.get('content-length') || 0)
      if (len > MAX_DOWNLOAD) return { ok: false, output: 'That file is larger than 40 MB. Pick a shorter one.' }
      bytes = Buffer.from(await res.arrayBuffer())
      if (bytes.length > MAX_DOWNLOAD)
        return { ok: false, output: 'That file is larger than 40 MB. Pick a shorter one.' }
      const type = res.headers.get('content-type') ?? ''
      if (/text\/html|application\/json/.test(type))
        return { ok: false, output: `${a.source} returned a web page instead of audio. Pick another.` }
    } catch (err) {
      return { ok: false, output: `Download failed: ${(err as Error)?.message ?? err}. Pick another.` }
    }
    fs.writeFileSync(abs, bytes)
    const credit = {
      title: a.title ?? null,
      creator: a.creator ?? null,
      license: licenseText(a),
      licenseCode: a.license,
      licenseUrl: a.license_url ?? null,
      source: a.source ?? null,
      page: a.foreign_landing_url ?? null,
      openverseId: a.id,
      creditRequired: a.license === 'by' || a.license === 'by-sa',
      line: creditLine(a),
    }
    fs.writeFileSync(`${abs}.credit.json`, JSON.stringify(credit, null, 2))
    const note = credit.creditRequired
      ? `Credit is REQUIRED (${credit.license}): the renderer adds it to <video>-CREDITS.md; also put it in the description wherever the video is posted.`
      : 'No credit required (public domain), but it is listed in the credits anyway.'
    return {
      ok: true,
      output: `Saved ${displayPath(abs)} — ${mmss(a.duration)}, ${(bytes.length / 1024 / 1024).toFixed(1)} MB, "${a.title}" by ${a.creator} (${a.source}).\n${note}${a.license === 'by-sa' ? '\nBY-SA: the finished video must be shared under CC BY-SA as well — tell the operator.' : ''}`,
    }
  },
}
