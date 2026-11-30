import { NextRequest, NextResponse } from 'next/server'
import { getSession, persistSession } from '@/lib/agent/session'
import { z } from 'zod'
import { id, parseBody } from '@/lib/http/validate'

/**
 * POST /api/sessions/[id]/auto-verify — save auto-verification settings
 */
const AutoVerifyBody = z.object({
  enabled: z.boolean(),
  mode: z.enum(['full', 'quick']),
  askFirst: z.boolean(),
  devCommand: z.string().optional(),
  port: z.number().optional(),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: sessionId } = await params
  const parsed = await parseBody(req, AutoVerifyBody)
  if (!parsed.ok) return parsed.response

  const session = getSession(sessionId)
  if (!session) {
    return NextResponse.json({ error: 'session not found' }, { status: 404 })
  }

  // Update session with new settings
  session.autoVerifySettings = parsed.data
  session.updatedAt = Date.now()

  // Persist to disk
  persistSession(session)

  return NextResponse.json({
    success: true,
    settings: session.autoVerifySettings,
  })
}
