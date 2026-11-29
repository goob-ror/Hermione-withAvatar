import { NextRequest, NextResponse } from 'next/server'
import { voxTranscribe, voxWarmAsr } from '@/lib/tts/voxcpm'

/**
 * Push-to-talk speech recognition (Whisper small on the CPU, in the voice service).
 *
 *   GET  /api/voice/transcribe            → start loading it; { ready }
 *   POST /api/voice/transcribe?lang=en|id → body: 16 kHz mono 16-bit PCM → { text, ms }
 */
const MAX_BYTES = 16000 * 2 * 60 // one minute

export async function GET() {
  const state = await voxWarmAsr()
  return NextResponse.json(state ?? { ready: false, error: 'the voice service is not installed' })
}

export async function POST(req: NextRequest) {
  const buf = new Uint8Array(await req.arrayBuffer())
  if (!buf.length || buf.length > MAX_BYTES || buf.length % 2) {
    return NextResponse.json({ error: 'send 16 kHz mono 16-bit PCM, at most one minute' }, { status: 400 })
  }
  try {
    const lang = req.nextUrl.searchParams.get('lang') ?? undefined
    return NextResponse.json(await voxTranscribe(buf, { lang, signal: req.signal }))
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? String(err) }, { status: 503 })
  }
}
