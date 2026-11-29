import fs from 'fs'
import path from 'path'
import { Readable } from 'stream'
import { NextRequest, NextResponse } from 'next/server'
import { autoclipFile } from '@/lib/capabilities/autoclip'

/**
 * GET /api/media/autoclip?file=<path> — an AutoClip clip for the chat player
 * (Range support so the video can seek). Only MP4s inside AutoClip's exports
 * folder; anything else is a 404.
 */
export async function GET(req: NextRequest) {
  const full = autoclipFile(req.nextUrl.searchParams.get('file') ?? '')
  if (!full) return NextResponse.json({ error: 'not found' }, { status: 404 })
  const size = fs.statSync(full).size
  const download = req.nextUrl.searchParams.get('download') === '1'
  const headers: Record<string, string> = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    ...(download ? { 'Content-Disposition': `attachment; filename="${path.basename(full).replace(/["\\r\n]/g, '_')}"` } : {}),
  }
  const range = req.headers.get('range')?.match(/bytes=(\d*)-(\d*)/)
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
    if (start >= size || start > end) return new NextResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    const stream = Readable.toWeb(fs.createReadStream(full, { start, end })) as ReadableStream
    return new NextResponse(stream, {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
    })
  }
  return new NextResponse(Readable.toWeb(fs.createReadStream(full)) as ReadableStream, { headers: { ...headers, 'Content-Length': String(size) } })
}
