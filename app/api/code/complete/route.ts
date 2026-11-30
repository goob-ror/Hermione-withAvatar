import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { parseBody } from '@/lib/http/validate'
import { helperCandidates, helperComplete } from '@/lib/agent/helpers'
import { buildCompletionPrompt, cleanCompletion, COMPLETION_SYSTEM, worthCompleting } from '@/lib/editor/complete'

/**
 * POST /api/code/complete { path, language, prefix, suffix } → { text, model, ms }
 * Ghost-text suggestion at the cursor from the "autocomplete" helper model
 * (Helpers menu: a fast cloud model by default, a local one later).
 * 204 when there is nothing to suggest or autocomplete is off.
 */
const Body = z.object({
  path: z.string().min(1).max(1000),
  language: z.string().max(40).default('plaintext'),
  prefix: z.string().max(200_000),
  suffix: z.string().max(200_000).default(''),
})

export async function GET() {
  const list = await helperCandidates('autocomplete').catch(() => [])
  return NextResponse.json({ enabled: list.length > 0, model: list[0] ? `${list[0].model}` : null })
}

export async function POST(req: NextRequest) {
  const parsed = await parseBody(req, Body)
  if (!parsed.ok) return parsed.response
  const r = parsed.data
  if (!worthCompleting(r.prefix, r.suffix)) return new NextResponse(null, { status: 204 })
  const started = Date.now()
  try {
    const out = await helperComplete('autocomplete', {
      system: COMPLETION_SYSTEM,
      prompt: buildCompletionPrompt(r),
      temperature: 0.1,
      timeoutMs: 6000,
    })
    const text = cleanCompletion(out.text, r)
    if (!text) return new NextResponse(null, { status: 204 })
    return NextResponse.json({ text, model: out.model, ms: Date.now() - started })
  } catch (err: any) {
    const off = /helper is off/i.test(String(err?.message))
    return NextResponse.json({ error: err?.message ?? String(err) }, { status: off ? 204 : 502 })
  }
}
