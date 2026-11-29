import fs from 'fs'
import path from 'path'
import type { ToolDef, ToolResult } from '@/lib/agent/types'
import { displayPath, resolveAllowed } from '@/lib/agent/paths'
import { cleanForSpeech, pcmToWav } from '@/lib/tts/audio'
import { elevenMusic, elevenSoundEffect, elevenStream, loadElevenConfig, wantsEleven } from '@/lib/tts/elevenlabs'
import { sanitizeTags, stripTags } from '@/lib/tts/expression'
import { isIndonesian, type VoiceLang } from '@/lib/tts/language'
import { readWav } from '@/lib/tts/speech'
import { voxHealth, voxInstalled, voxSpeak } from '@/lib/tts/voxcpm'

/**
 * Sound for her videos (motion-video skill): her own voice as narration, and
 * sound effects and music from ElevenLabs. Each writes an audio file the video
 * page then places on its timeline with <audio data-track=…>.
 * Without ElevenLabs she uses the skill's offline kit (sounds.mjs).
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
/** Length of a 128 kbit/s MP3 (what ElevenLabs returns). */
const mp3Seconds = (bytes: number) => secs((bytes * 8) / 128_000)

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

export const soundEffect: ToolDef = {
  name: 'sound_effect',
  description:
    'Generate a sound effect from a description with ElevenLabs (e.g. "soft cinematic whoosh", "glass ping", "crowd cheering", "rain on a window") to an .mp3, for a video. Uses ElevenLabs credits. ' +
    "For common motion-graphics sounds (whoosh, pop, click, riser, impact, ding…) prefer the motion-video skill's free offline kit.",
  group: 'shell',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'What it should sound like, concretely' },
      path: { type: 'string', description: 'The .mp3 file to write, e.g. videos/launch/sfx-door.mp3' },
      seconds: { type: 'number', description: 'Length, 0.5–30 s (optional: ElevenLabs picks)' },
      loop: { type: 'boolean', description: 'Make it loop seamlessly (ambiences)' },
    },
    required: ['prompt', 'path'],
  },
  async run(args) {
    const prompt = String(args.prompt ?? '').trim()
    if (!prompt) return { ok: false, output: 'prompt is required' }
    if (!loadElevenConfig().apiKey) {
      return {
        ok: false,
        output:
          "ElevenLabs isn't set up, so you can't generate sound effects. Use the motion-video skill's offline kit (sounds.mjs kit) instead.",
      }
    }
    try {
      const abs = target(args.path, ['.mp3'])
      const mp3 = await elevenSoundEffect(prompt, { seconds: Number(args.seconds) || undefined, loop: !!args.loop })
      fs.writeFileSync(abs, mp3)
      return {
        ok: true,
        output: `Wrote ${displayPath(abs)} — about ${mp3Seconds(mp3.length)} s (ElevenLabs sound effect: "${prompt}").`,
      }
    } catch (err) {
      return fail(err)
    }
  },
}

export const musicMake: ToolDef = {
  name: 'music_make',
  description:
    'Compose a piece of music from a description with ElevenLabs Music to an .mp3, for a video soundtrack (e.g. "warm upbeat lo-fi, soft piano and light drums, 92 bpm, instrumental, no vocals"). ' +
    'Say "instrumental, no vocals" unless the operator wants singing. Uses the operator\'s ElevenLabs music credits, so they approve each piece. ' +
    "Without ElevenLabs, use the operator's own music file or the motion-video skill's offline beds (sounds.mjs bed).",
  group: 'shell',
  tier: 'confirm',
  parameters: {
    type: 'object',
    properties: {
      prompt: {
        type: 'string',
        description: 'Genre, mood, instruments, tempo, structure (e.g. "builds up, big finish at the end")',
      },
      path: { type: 'string', description: 'The .mp3 file to write, e.g. videos/launch/music.mp3' },
      seconds: { type: 'number', description: 'Length, 10–300 s: the video length (or a bit more)' },
    },
    required: ['prompt', 'path', 'seconds'],
  },
  async run(args) {
    const prompt = String(args.prompt ?? '').trim()
    if (!prompt) return { ok: false, output: 'prompt is required' }
    if (!loadElevenConfig().apiKey) {
      return {
        ok: false,
        output:
          "ElevenLabs isn't set up, so you can't compose music. Use the operator's own music file or the motion-video skill's offline beds (sounds.mjs bed).",
      }
    }
    const seconds = Math.min(300, Math.max(10, Number(args.seconds) || 30))
    try {
      const abs = target(args.path, ['.mp3'])
      const mp3 = await elevenMusic(prompt, { seconds })
      fs.writeFileSync(abs, mp3)
      return {
        ok: true,
        output: `Wrote ${displayPath(abs)} — about ${mp3Seconds(mp3.length)} s (ElevenLabs music: "${prompt}").`,
      }
    } catch (err) {
      return fail(err)
    }
  },
}
