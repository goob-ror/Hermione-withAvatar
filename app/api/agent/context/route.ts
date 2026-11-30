import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/agent/session'
import { getPersistenceManager } from '@/lib/agent/context-persistence'
import { needsCompression } from '@/lib/agent/context-compression'
import { z } from 'zod'
import { id, parseBody } from '@/lib/http/validate'

/**
 * GET /api/agent/context — check if context needs compression
 */
const CheckBody = z.object({
  sessionId: id(),
})

export async function GET(req: NextRequest) {
  const sessionId = new URL(req.url).searchParams.get('sessionId')
  
  if (!sessionId) {
    return NextResponse.json({ error: 'sessionId required' }, { status: 400 })
  }

  const session = getSession(sessionId)
  if (!session) {
    return NextResponse.json({ error: 'session not found' }, { status: 404 })
  }

  const needed = needsCompression(session.messages)
  const manager = getPersistenceManager(session)
  const state = manager.getState()

  return NextResponse.json({
    needed,
    isCompressing: state.isCompressing,
    lastCompression: state.lastCompression,
  })
}

/**
 * POST /api/agent/context — manually trigger compression
 */
const CompressBody = z.object({
  sessionId: id(),
})

export async function POST(req: NextRequest) {
  const parsed = await parseBody(req, CompressBody)
  if (!parsed.ok) return parsed.response
  
  const { sessionId } = parsed.data

  const session = getSession(sessionId)
  if (!session) {
    return NextResponse.json({ error: 'session not found' }, { status: 404 })
  }

  try {
    const manager = getPersistenceManager(session)
    const result = await manager.compress()

    return NextResponse.json({
      success: true,
      result,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Compression failed' },
      { status: 500 },
    )
  }
}
