import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { parseBody } from '@/lib/http/validate'
import { ELEVEN_MODELS, elevenUsage, elevenVoices, loadElevenConfig, saveElevenConfig, type ElevenConfig } from '@/lib/tts/elevenlabs'

/**
 * ElevenLabs settings for Hermione's voice.
 *   GET                → settings (the key itself is never returned) + this month's usage
 *   GET ?voices=1      → the account's voices
 *   PUT { apiKey?, voiceId?, voiceName?, model?, use?, reserve? } → saved settings
 *       apiKey "" removes the saved key.
 */
function publicView(cfg: ElevenConfig) {
  const { apiKey, ...rest } = cfg
  return {
    ...rest,
    keySet: !!apiKey,
    keyHint: apiKey ? `…${apiKey.slice(-4)}` : null,
    keyFromEnv: !!apiKey && !!process.env.ELEVENLABS_API_KEY && apiKey === process.env.ELEVENLABS_API_KEY.trim(),
    models: ELEVEN_MODELS,
  }
}

export async function GET(req: NextRequest) {
  const cfg = loadElevenConfig()
  if (req.nextUrl.searchParams.has('voices')) {
    try {
      return NextResponse.json({ voices: await elevenVoices(cfg) })
    } catch (err: any) {
      return NextResponse.json({ error: err?.message ?? String(err) }, { status: 502 })
    }
  }
  const usage = await elevenUsage(cfg, req.nextUrl.searchParams.has('fresh'))
  return NextResponse.json({ ...publicView(cfg), usage })
}

const Body = z.object({
  apiKey: z.string().trim().max(200).optional(),
  voiceId: z.string().trim().max(100).optional(),
  voiceName: z.string().trim().max(100).optional(),
  model: z.enum(ELEVEN_MODELS.map((m) => m.id) as [string, ...string[]]).optional(),
  use: z.enum(['off', 'summaries', 'all']).optional(),
  reserve: z.number().int().min(0).max(100_000).optional(),
})

export async function PUT(req: NextRequest) {
  const parsed = await parseBody(req, Body)
  if (!parsed.ok) return parsed.response
  const cfg = saveElevenConfig(parsed.data)
  const usage = await elevenUsage(cfg, true)
  return NextResponse.json({ ...publicView(cfg), usage })
}
