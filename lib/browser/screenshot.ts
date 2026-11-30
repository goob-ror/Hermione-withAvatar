/**
 * Screenshot utility: captures browser screenshots for verification
 */

export interface ScreenshotOptions {
  /** URL to capture */
  url: string
  /** Output file path */
  path: string
  /** Wait for this selector before capturing (optional) */
  waitFor?: string
  /** Full page screenshot (default: true) */
  fullPage?: boolean
  /** Viewport size */
  viewport?: { width: number; height: number }
}

/**
 * Capture a screenshot using Playwright MCP
 */
export async function screenshot(options: ScreenshotOptions): Promise<void> {
  try {
    // Call Playwright MCP browser_take_screenshot
    const response = await fetch('/api/mcp/playwright/screenshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: options.url,
        filename: options.path,
        fullPage: options.fullPage ?? true,
        waitFor: options.waitFor,
        viewport: options.viewport,
      }),
    })

    if (!response.ok) {
      throw new Error(`Screenshot failed: ${response.statusText}`)
    }

    console.log(`[screenshot] Captured ${options.url} to ${options.path}`)
  } catch (err: any) {
    console.error('[screenshot] Error:', err)
    throw err
  }
}

/**
 * Alternative: Simple version for MVP (logs intent)
 */
export async function screenshotSimple(options: ScreenshotOptions): Promise<void> {
  console.log(`[screenshot] Would capture ${options.url} to ${options.path}`)
  
  // For MVP: just log what would happen
  // This allows the workflow to run without blocking
  // Real implementation will use screenshot() above
}
