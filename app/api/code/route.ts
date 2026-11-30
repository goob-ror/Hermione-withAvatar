import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { parseBody } from '@/lib/http/validate'
import { getSession } from '@/lib/agent/session'
import { withWorkspace } from '@/lib/agent/workspace'
import { EditorError, languageOf, listDir, projectRoot, readText, saveText, savedVersions, statFiles, undoLastSave } from '@/lib/editor/files'

/**
 * The code editor's file access (lib/editor/files.ts), in the session's project folder.
 *   GET ?op=root                    → { root }
 *   GET ?op=tree&dir=src            → { entries }
 *   GET ?op=file&path=src/a.ts      → { path, content, mtime, size, language, versions }
 *   GET ?op=stat&paths=a.ts,b.ts    → { mtimes }   (changes made outside the editor)
 *   PUT  { path, content, baseMtime?, force? } → save (409 if it changed on disk)
 *   POST { op: "undo", path }       → put back the version before the last save
 * All take sessionId (the session's @folder workspace).
 */
function inWorkspace<T>(sessionId: string | null | undefined, fn: () => T): T {
  const workspace = sessionId ? getSession(sessionId)?.workspace : undefined
  return withWorkspace(workspace, fn)
}

function fail(err: any) {
  const status = err instanceof EditorError ? err.status : /escapes|outside|granted|not allowed/i.test(String(err?.message)) ? 403 : 500
  return NextResponse.json({ error: err?.message ?? String(err) }, { status })
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams
  try {
    return inWorkspace(q.get('sessionId'), () => {
      switch (q.get('op')) {
        case 'root':
          return NextResponse.json({ root: projectRoot() })
        case 'tree':
          return NextResponse.json({ entries: listDir(q.get('dir') || '.') })
        case 'file': {
          const p = q.get('path') ?? ''
          const f = readText(p)
          return NextResponse.json({ ...f, language: languageOf(f.path), versions: savedVersions(p) })
        }
        case 'stat':
          return NextResponse.json({ mtimes: statFiles((q.get('paths') ?? '').split(',').filter(Boolean)) })
        default:
          return NextResponse.json({ error: 'op must be root, tree, file or stat' }, { status: 400 })
      }
    })
  } catch (err) {
    return fail(err)
  }
}

const SaveBody = z.object({
  sessionId: z.string().max(200).optional(),
  path: z.string().min(1).max(1000),
  content: z.string(),
  baseMtime: z.number().optional(),
  force: z.boolean().optional(),
})

export async function PUT(req: NextRequest) {
  const parsed = await parseBody(req, SaveBody)
  if (!parsed.ok) return parsed.response
  const b = parsed.data
  try {
    return inWorkspace(b.sessionId, () => NextResponse.json(saveText(b.path, b.content, { baseMtime: b.baseMtime, force: b.force })))
  } catch (err) {
    return fail(err)
  }
}

const UndoBody = z.object({ sessionId: z.string().max(200).optional(), op: z.literal('undo'), path: z.string().min(1).max(1000) })

export async function POST(req: NextRequest) {
  const parsed = await parseBody(req, UndoBody)
  if (!parsed.ok) return parsed.response
  try {
    return inWorkspace(parsed.data.sessionId, () => NextResponse.json(undoLastSave(parsed.data.path)))
  } catch (err) {
    return fail(err)
  }
}
