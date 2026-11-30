/**
 * Verification Workflow: Orchestrates dev server, screenshot, and visual analysis
 */

import { getDevServer, type DevServerConfig } from './dev-server-manager'
import { verifyVisual, quickCheckLogs, type VerificationResult } from './visual-verifier'
import { screenshotSimple as screenshot } from '@/lib/browser/screenshot'
import path from 'path'
import fs from 'fs'

export interface VerificationWorkflowConfig {
  /** Project root directory */
  projectRoot: string
  /** Dev server command (e.g., "npm run dev") */
  devCommand: string
  /** Port the dev server runs on */
  port: number
  /** URL to verify (default: http://localhost:{port}) */
  url?: string
  /** Skip visual verification (only check logs) */
  skipVisual?: boolean
}

export interface WorkflowResult {
  /** Overall success */
  success: boolean
  /** Dev server started successfully */
  serverStarted: boolean
  /** No errors in logs */
  logsClean: boolean
  /** Visual verification result (if enabled) */
  visual?: VerificationResult
  /** Error messages */
  errors: string[]
  /** Time taken (ms) */
  duration: number
}

/**
 * Run complete verification workflow
 */
export async function runVerificationWorkflow(
  config: VerificationWorkflowConfig,
  changesDescription: string,
): Promise<WorkflowResult> {
  const startTime = Date.now()
  const result: WorkflowResult = {
    success: false,
    serverStarted: false,
    logsClean: false,
    errors: [],
    duration: 0,
  }

  try {
    // Step 1: Ensure dev server is running
    const devServer = getDevServer({
      command: config.devCommand,
      cwd: config.projectRoot,
      port: config.port,
      readyPattern: /ready|compiled|started/i,
      errorPattern: /error|failed|cannot/i,
    })

    if (!devServer.isReady()) {
      console.log('[verify] Starting dev server...')
      await devServer.start()
    }

    result.serverStarted = true
    console.log('[verify] Dev server ready')

    // Step 2: Wait a moment for page to fully load
    await new Promise(resolve => setTimeout(resolve, 2000))

    // Step 3: Check logs for errors
    const logs = devServer.getLogs(50)
    const logCheck = quickCheckLogs(logs)
    
    if (logCheck.hasErrors) {
      result.errors.push(...logCheck.errors)
      console.warn('[verify] Errors found in logs:', logCheck.errors)
    } else {
      result.logsClean = true
      console.log('[verify] No errors in logs')
    }

    // Step 4: Visual verification (if enabled)
    if (!config.skipVisual) {
      const url = config.url || `http://localhost:${config.port}`
      
      // Create screenshots directory if it doesn't exist
      const screenshotsDir = path.join(config.projectRoot, '.hermione', 'screenshots')
      if (!fs.existsSync(screenshotsDir)) {
        fs.mkdirSync(screenshotsDir, { recursive: true })
      }

      const screenshotPath = path.join(
        screenshotsDir,
        `verify-${Date.now()}.png`
      )

      console.log('[verify] Capturing screenshot...')
      await screenshot({ url, path: screenshotPath })

      console.log('[verify] Analyzing screenshot...')
      const visual = await verifyVisual({
        screenshotPath,
        changesDescription,
        url,
      })

      result.visual = visual

      if (!visual.passed) {
        result.errors.push(...visual.issues)
        console.warn('[verify] Visual issues found:', visual.issues)
      } else {
        console.log('[verify] Visual verification passed')
      }
    }

    // Overall success: server started, logs clean, visual passed (if enabled)
    result.success = 
      result.serverStarted &&
      result.logsClean &&
      (!result.visual || result.visual.passed)

  } catch (err: any) {
    result.errors.push(`Verification failed: ${err.message}`)
    console.error('[verify] Workflow error:', err)
  } finally {
    result.duration = Date.now() - startTime
  }

  return result
}

/**
 * Quick verification (logs only, no visual)
 */
export async function quickVerify(
  config: VerificationWorkflowConfig,
): Promise<WorkflowResult> {
  return runVerificationWorkflow(
    { ...config, skipVisual: true },
    'Quick verification',
  )
}

/**
 * Format verification result for Hermione to speak
 */
export function formatVerificationReport(result: WorkflowResult): string {
  if (result.success) {
    return `Verification passed! The changes are working correctly.${
      result.visual?.observations.length 
        ? ` ${result.visual.observations.join('. ')}`
        : ''
    }`
  }

  const parts = ['Verification found issues:']
  
  if (!result.serverStarted) {
    parts.push('- Dev server failed to start')
  }

  if (!result.logsClean) {
    parts.push(`- Errors in logs: ${result.errors.slice(0, 2).join('; ')}`)
  }

  if (result.visual && !result.visual.passed) {
    parts.push(`- Visual issues: ${result.visual.issues.slice(0, 2).join('; ')}`)
    
    if (result.visual.fixes.length > 0) {
      parts.push(`\nSuggested fixes: ${result.visual.fixes.join('; ')}`)
    }
  }

  return parts.join('\n')
}
