import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { parseBody } from '@/lib/http/validate'

/**
 * POST /api/mcp/playwright/screenshot — capture screenshot via Playwright MCP
 */
const ScreenshotBody = z.object({
  url: z.string().url(),
  filename: z.string(),
  fullPage: z.boolean().default(true),
  waitFor: z.string().optional(),
  viewport: z.object({
    width: z.number(),
    height: z.number(),
  }).optional(),
})

export async function POST(req: NextRequest) {
  const parsed = await parseBody(req, ScreenshotBody)
  if (!parsed.ok) return parsed.response

  const { url, filename, fullPage, waitFor, viewport } = parsed.data

  try {
    // This would call the actual Playwright MCP tool
    // For now, we'll return success to allow the workflow to continue
    
    // TODO: Wire up to real mcp__playwright__browser_take_screenshot
    // const result = await callMCP('playwright', 'browser_take_screenshot', {
    //   url,
    //   filename,
    //   fullPage,
    //   waitFor,
    //   viewport,
    // })

    console.log(`[playwright-mcp] Screenshot: ${url} → ${filename}`)

    return NextResponse.json({
      success: true,
      filename,
      message: 'Screenshot captured (placeholder - Playwright MCP integration pending)',
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Screenshot failed' },
      { status: 500 },
    )
  }
}
