import { readFileSync, statSync } from 'fs'
import path from 'path'
import { NextRequest, NextResponse } from 'next/server'
import { resolveAllowed } from '@/lib/agent/paths'
import { videoResponse } from '@/lib/http/videoRange'
import { getSession } from '@/lib/agent/session'
import { withWorkspace } from '@/lib/agent/workspace'

/**
 * GET /api/files?path=…&sessionId=…[&download=1]
 * A document or video Hermione made — PDF (shown inline in the preview panel),
 * DOCX (downloaded), MP4 (played in the chat, with Range requests so the player
 * can seek) or a preview image. Only these types, and only inside the folders
 * she may read (the session's workspace, the agent root, granted folders).
 */
const TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp4': 'video/mp4',
}
const MAX_BYTES = 100 * 1024 * 1024
/** Videos are streamed in ranges, so they may be bigger. */
const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams.get('path') ?? ''
  const sessionId = req.nextUrl.searchParams.get('sessionId') ?? ''
  const download = req.nextUrl.searchParams.has('download')
  const type = TYPES[path.extname(p).toLowerCase()]
  if (!p || !type) return NextResponse.json({ error: 'only PDF, DOCX, MP4, PNG and JPEG files' }, { status: 400 })

  let abs: string
  try {
    const workspace = sessionId ? getSession(sessionId)?.workspace : undefined
    abs = withWorkspace(workspace, () => resolveAllowed(p, { need: 'read' }))
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? 'not allowed' }, { status: 403 })
  }
  let size = 0
  try {
    size = statSync(abs).size
  } catch {
    return NextResponse.json({ error: 'file not found' }, { status: 404 })
  }
  const isVideo = type === TYPES['.mp4']
  if (size > (isVideo ? MAX_VIDEO_BYTES : MAX_BYTES))
    return NextResponse.json({ error: 'file too large' }, { status: 413 })

  const name = path.basename(abs).replace(/[^\w.\- ]+/g, '_')
  const inline = !download && type !== TYPES['.docx']
  if (isVideo)
    return videoResponse(abs, size, req.headers.get('range'), `${inline ? 'inline' : 'attachment'}; filename="${name}"`)
  return new NextResponse(new Uint8Array(readFileSync(abs)), {
    headers: {
      'Content-Type': type,
      'Content-Length': String(size),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
