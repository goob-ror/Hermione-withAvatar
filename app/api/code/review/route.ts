import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/agent/session'
import { reviewCode } from '@/lib/editor/code-reviewer'
import { z } from 'zod'
import { id, parseBody } from '@/lib/http/validate'

/**
 * POST /api/code/review — AI code review
 */
const ReviewBody = z.object({
  sessionId: id(),
  content: z.string(),
  language: z.string(),
  filePath: z.string(),
})

export async function POST(req: NextRequest) {
  const parsed = await parseBody(req, ReviewBody)
  if (!parsed.ok) return parsed.response

  const { sessionId, content, language, filePath } = parsed.data

  const session = getSession(sessionId)
  if (!session) {
    return NextResponse.json({ error: 'session not found' }, { status: 404 })
  }

  try {
    const comments = await reviewCode({
      content,
      language,
      filePath,
    })

    return NextResponse.json({
      success: true,
      comments,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Review failed' },
      { status: 500 },
    )
  }
}
