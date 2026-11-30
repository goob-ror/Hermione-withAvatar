import { readFileSync, statSync } from 'fs'
import path from 'path'
import { NextResponse } from 'next/server'

/**
 * GET /api/monaco/vs/… — the Monaco editor (VS Code's editor) served from the
 * installed monaco-editor package, so the code editor works offline and never
 * loads scripts from a CDN. Only files inside monaco-editor/min/vs.
 */
const ROOT = path.join(/* turbopackIgnore: true */ process.cwd(), 'node_modules', 'monaco-editor', 'min', 'vs')
const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ttf': 'font/ttf',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
}

export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const parts = (await params).path ?? []
  if (parts[0] !== 'vs') return NextResponse.json({ error: 'not found' }, { status: 404 })
  const file = path.resolve(ROOT, ...parts.slice(1))
  const type = TYPES[path.extname(file).toLowerCase()]
  if (!type || (file !== ROOT && !file.startsWith(ROOT + path.sep))) return NextResponse.json({ error: 'not found' }, { status: 404 })
  try {
    if (!statSync(file).isFile()) throw new Error('not a file')
    return new NextResponse(new Uint8Array(readFileSync(file)), {
      headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' },
    })
  } catch {
    return NextResponse.json({ error: 'not found' }, { status: 404 })
  }
}
