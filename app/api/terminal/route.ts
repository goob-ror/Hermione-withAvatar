import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { id, parseBody } from '@/lib/http/validate'
import {
  closeTerminal,
  getTerminal,
  interrupt,
  subscribe,
  terminalSnapshot,
  writeInput,
  listTerminals,
} from '@/lib/terminal/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Snapshot for a session, or the list of live terminals. */
export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get('sessionId')

  if (!sessionId) {
    return NextResponse.json({ terminals: listTerminals() })
  }

  const stream = req.nextUrl.searchParams.get('stream')
  if (stream !== '1') {
    const snap = terminalSnapshot(sessionId)
    return NextResponse.json({ sessionId, ...snap })
  }

  // Live byte stream. Replays the ring buffer first so a reconnecting client
  // never loses scrollback, then forwards every new chunk.
  const encoder = new TextEncoder()
  const t = getTerminal(sessionId)

  const body = new ReadableStream({
    start(controller) {
      const send = (obj: unknown) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(obj)}\n`))
        } catch {
          /* client gone */
        }
      }

      send({ type: 'snapshot', buffer: t.buffer, shell: t.shell })

      const unsubscribe = subscribe(sessionId, (chunk) => {
        send({ type: 'chunk', ...chunk })
      })

      const keepAlive = setInterval(() => send({ type: 'ping', at: Date.now() }), 15000)

      const cleanup = () => {
        clearInterval(keepAlive)
        unsubscribe()
        try {
          controller.close()
        } catch {
          /* already closed */
        }
      }

      req.signal.addEventListener('abort', cleanup)
    },
  })

  return new Response(body, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  })
}

/** Operator input: raw keystrokes or a submitted line. */
const TerminalInput = z.object({ sessionId: id(), input: z.string().min(1).max(20_000) })

export async function POST(req: NextRequest) {
  const parsed = await parseBody(req, TerminalInput)
  if (!parsed.ok) return parsed.response
  const { sessionId, input: data } = parsed.data

  const result = writeInput(sessionId, data)
  return NextResponse.json(result, { status: result.ok ? 200 : 409 })
}

/**
 * Interrupt — kills the shell tree and starts a fresh one in the same scrollback.
 * With &close=1: end the conversation's terminal and its background processes for good.
 */
export async function DELETE(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get('sessionId')
  if (!sessionId) return NextResponse.json({ error: 'sessionId is required' }, { status: 400 })
  if (req.nextUrl.searchParams.get('close') === '1') {
    const { stopSessionProcesses } = await import('@/lib/tools/process')
    return NextResponse.json({ terminal: closeTerminal(sessionId), processes: await stopSessionProcesses(sessionId) })
  }
  const by = req.nextUrl.searchParams.get('by') === 'agent' ? 'agent' : 'user'
  return NextResponse.json(interrupt(sessionId, by))
}
