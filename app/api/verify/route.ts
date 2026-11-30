import { NextRequest, NextResponse } from 'next/server'
import { runVerificationWorkflow, quickVerify, formatVerificationReport, type VerificationWorkflowConfig } from '@/lib/agent/verify-workflow'
import { z } from 'zod'
import { parseBody } from '@/lib/http/validate'

/**
 * POST /api/verify — run verification workflow
 */
const VerifyBody = z.object({
  projectRoot: z.string(),
  devCommand: z.string().default('npm run dev'),
  port: z.number().default(3000),
  url: z.string().optional(),
  skipVisual: z.boolean().default(false),
  changesDescription: z.string(),
})

export async function POST(req: NextRequest) {
  const parsed = await parseBody(req, VerifyBody)
  if (!parsed.ok) return parsed.response

  const { changesDescription, ...config } = parsed.data

  try {
    const result = await runVerificationWorkflow(config, changesDescription)

    return NextResponse.json({
      success: result.success,
      report: formatVerificationReport(result),
      details: result,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Verification failed' },
      { status: 500 },
    )
  }
}

/**
 * GET /api/verify/quick — quick log-only verification
 */
export async function GET(req: NextRequest) {
  const projectRoot = req.nextUrl.searchParams.get('projectRoot')
  const devCommand = req.nextUrl.searchParams.get('devCommand') || 'npm run dev'
  const port = parseInt(req.nextUrl.searchParams.get('port') || '3000')

  if (!projectRoot) {
    return NextResponse.json({ error: 'projectRoot required' }, { status: 400 })
  }

  try {
    const result = await quickVerify({
      projectRoot,
      devCommand,
      port,
      skipVisual: true,
    })

    return NextResponse.json({
      success: result.success,
      report: formatVerificationReport(result),
      details: result,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Quick verification failed' },
      { status: 500 },
    )
  }
}
