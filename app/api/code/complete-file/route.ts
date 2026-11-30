import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/agent/session'
import { completeFile, findRelatedFiles } from '@/lib/editor/whole-file-completer'
import type { FileContext } from '@/lib/editor/context-analyzer'
import { z } from 'zod'
import { id, parseBody } from '@/lib/http/validate'

/**
 * POST /api/code/complete-file — whole-file completion using AI
 */
const CompleteBody = z.object({
  sessionId: id(),
  path: z.string(),
  language: z.string(),
  content: z.string(),
})

export async function POST(req: NextRequest) {
  const parsed = await parseBody(req, CompleteBody)
  if (!parsed.ok) return parsed.response

  const { sessionId, path, language, content } = parsed.data

  const session = getSession(sessionId)
  if (!session) {
    return NextResponse.json({ error: 'session not found' }, { status: 404 })
  }

  try {
    const ctx: FileContext = { path, language, content }
    const relatedFiles = findRelatedFiles(ctx)
    
    const result = await completeFile({
      file: ctx,
      relatedFiles,
    })

    return NextResponse.json({
      success: true,
      content: result.content,
      model: result.model,
      providerId: result.providerId,
      contextUsed: result.contextUsed,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Completion failed' },
      { status: 500 },
    )
  }
}
