import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { revertTurn, sessionChanges, turnChanges, turnFileDiff } from '@/lib/agent/checkpoints'
import { id, parseBody } from '@/lib/http/validate'

/**
 * GET  /api/agent/changes?sessionId=…[&turn=N[&file=…]] — what Hermione changed
 *      (every turn, one turn, or one file's diff).
 * POST /api/agent/changes { sessionId, turn, action: 'revert' } — undo a turn's
 *      file changes. Files changed since are never overwritten (reported back).
 */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams
  const sessionId = p.get('sessionId') ?? ''
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(sessionId)) return NextResponse.json({ error: 'bad sessionId' }, { status: 400 })
  const turn = p.get('turn')
  if (turn === null) return NextResponse.json({ turns: sessionChanges(sessionId) })
  const n = Number(turn)
  if (!Number.isInteger(n) || n < 0) return NextResponse.json({ error: 'bad turn' }, { status: 400 })
  const file = p.get('file')
  if (file) {
    const diff = turnFileDiff(sessionId, n, file)
    return diff === null ? NextResponse.json({ error: 'no diff for that file' }, { status: 404 }) : NextResponse.json({ diff })
  }
  return NextResponse.json(turnChanges(sessionId, n) ?? { turn: n, reverted: false, files: [] })
}

const Body = z.object({ sessionId: id(), turn: z.number().int().min(0), action: z.literal('revert') })

export async function POST(req: NextRequest) {
  const parsed = await parseBody(req, Body)
  if (!parsed.ok) return parsed.response
  const { sessionId, turn } = parsed.data
  return NextResponse.json(revertTurn(sessionId, turn))
}
