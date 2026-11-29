import { createReadStream } from 'fs'
import { Readable } from 'stream'

/**
 * An MP4 from disk as a streamed response: the whole file (downloads), or the
 * byte range a <video> player asks for (206), so it can seek without loading
 * everything first.
 */
export function parseRange(range: string | null, size: number): { start: number; end: number } | 'invalid' | null {
  const m = range?.match(/^bytes=(\d*)-(\d*)$/)
  if (!m || (!m[1] && !m[2])) return null
  let start: number
  let end: number
  if (!m[1]) {
    // bytes=-N: the last N bytes
    start = Math.max(0, size - Number(m[2]))
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  }
  if (start >= size || start > end) return 'invalid'
  return { start, end }
}

export function videoResponse(abs: string, size: number, range: string | null, disposition: string): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Content-Disposition': disposition,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }
  const r = parseRange(range, size)
  if (r === 'invalid')
    return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } })
  const stream = (start: number, end: number) =>
    Readable.toWeb(createReadStream(abs, { start, end })) as ReadableStream<Uint8Array>
  if (!r)
    return new Response(stream(0, Math.max(0, size - 1)), { headers: { ...headers, 'Content-Length': String(size) } })
  return new Response(stream(r.start, r.end), {
    status: 206,
    headers: {
      ...headers,
      'Content-Range': `bytes ${r.start}-${r.end}/${size}`,
      'Content-Length': String(r.end - r.start + 1),
    },
  })
}
