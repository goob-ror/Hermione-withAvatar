import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { parseBody } from '@/lib/http/validate'
import { voxPausedReason, voxPeek, voxResume, voxSuspend, voxUnload } from '@/lib/tts/voxcpm'

/**
 * POST /api/voice/power — the desktop app frees or restores the GPU.
 *   suspend { reason } → unload and stay unloaded (a game is running)
 *   resume  { preload } → allowed again; preload starts loading now
 *   unload             → unload now; the next line reloads it (hidden a long time)
 *   wake               → start loading now (window shown again)
 * GET → { state, paused }.
 */
const Body = z.object({
  action: z.enum(['suspend', 'resume', 'unload', 'wake']),
  reason: z.string().max(200).optional(),
  preload: z.boolean().optional(),
})

export async function GET() {
  return NextResponse.json({ ...(await voxPeek()), paused: voxPausedReason() })
}

export async function POST(req: NextRequest) {
  const parsed = await parseBody(req, Body)
  if (!parsed.ok) return parsed.response
  const { action, reason, preload } = parsed.data
  if (action === 'suspend') await voxSuspend(reason || 'a fullscreen app is running')
  else if (action === 'resume') voxResume(preload ?? false)
  else if (action === 'unload') {
    if (!voxPausedReason()) await voxUnload()
  } else if (!voxPausedReason()) voxResume(true)
  console.warn(`[voice] ${action}${reason ? `: ${reason}` : ''}`)
  return NextResponse.json({ ...(await voxPeek()), paused: voxPausedReason() })
}
