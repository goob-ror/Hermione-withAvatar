import { NextResponse } from 'next/server'
import { readImage } from '@/lib/agent/images'

/** GET /api/attachments/<name> — a picture you attached to a message (for reopened chats). */
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  const img = readImage(name)
  if (!img) return NextResponse.json({ error: 'not found' }, { status: 404 })
  return new NextResponse(new Uint8Array(img.bytes), {
    headers: {
      'Content-Type': img.mime,
      // Names are content hashes: the bytes behind one never change.
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
