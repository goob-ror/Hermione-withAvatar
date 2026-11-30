/**
 * Auto-verification hooks for the agent loop
 * 
 * These functions can be called after code changes to trigger verification.
 * Integration points:
 * - After fs_edit/fs_write in tool execution
 * - On user command "verify"
 * - Before marking tasks complete
 */

import { runVerificationWorkflow, quickVerify, formatVerificationReport, type VerificationWorkflowConfig } from './verify-workflow'
import type { Session } from './session'

/**
 * Settings for auto-verification
 */
export interface AutoVerifySettings {
  /** Enable auto-verification after code changes */
  enabled: boolean
  /** Mode: 'full' includes visual, 'quick' is logs only */
  mode: 'full' | 'quick'
  /** Ask user before running verification */
  askFirst: boolean
  /** Dev command to run (auto-detected if not set) */
  devCommand?: string
  /** Port the dev server uses */
  port?: number
}

const DEFAULT_SETTINGS: AutoVerifySettings = {
  enabled: true,
  mode: 'quick', // Start with quick mode (logs only)
  askFirst: false,
  port: 3210, // Hermione's default port
}

/**
 * Check if auto-verification should run
 */
export function shouldAutoVerify(session: Session, filesChanged: string[]): boolean {
  // Get settings from session or use defaults
  const settings = session.autoVerifySettings || DEFAULT_SETTINGS

  if (!settings.enabled) return false
  
  // Only verify if code/component files changed
  const relevantFiles = filesChanged.filter(f => 
    f.match(/\.(ts|tsx|js|jsx|css|html|vue)$/)
  )

  return relevantFiles.length > 0
}

/**
 * Run auto-verification after code changes
 */
export async function autoVerifyAfterChanges(params: {
  session: Session
  filesChanged: string[]
  changesDescription: string
}): Promise<{ success: boolean; message: string }> {
  const { session, filesChanged, changesDescription } = params

  if (!shouldAutoVerify(session, filesChanged)) {
    return { success: true, message: 'Verification skipped' }
  }

  const settings = session.autoVerifySettings || DEFAULT_SETTINGS
  const projectRoot = session.workspace || process.cwd()

  const config: VerificationWorkflowConfig = {
    projectRoot,
    devCommand: settings.devCommand || 'npm run dev',
    port: settings.port || 3210,
    skipVisual: settings.mode === 'quick',
  }

  try {
    if (settings.mode === 'quick') {
      // Quick verification (logs only)
      const result = await quickVerify(config)
      const message = formatVerificationReport(result)
      
      return {
        success: result.success,
        message,
      }
    } else {
      // Full verification with visual
      const result = await runVerificationWorkflow(config, changesDescription)
      const message = formatVerificationReport(result)
      
      return {
        success: result.success,
        message,
      }
    }
  } catch (err: any) {
    console.error('[auto-verify] Error:', err)
    return {
      success: false,
      message: `Verification failed: ${err.message}`,
    }
  }
}

/**
 * Handle user command to verify
 */
export async function handleVerifyCommand(session: Session, mode?: 'full' | 'quick'): Promise<string> {
  const settings = session.autoVerifySettings || DEFAULT_SETTINGS
  const projectRoot = session.workspace || process.cwd()

  const config: VerificationWorkflowConfig = {
    projectRoot,
    devCommand: settings.devCommand || 'npm run dev',
    port: settings.port || 3210,
    skipVisual: mode === 'quick',
  }

  try {
    if (mode === 'quick') {
      const result = await quickVerify(config)
      return formatVerificationReport(result)
    } else {
      const result = await runVerificationWorkflow(config, 'User requested verification')
      return formatVerificationReport(result)
    }
  } catch (err: any) {
    return `Verification failed: ${err.message}`
  }
}

/**
 * Detect dev command from package.json
 */
export function detectDevCommand(projectRoot: string): string {
  try {
    const fs = require('fs')
    const path = require('path')
    const packageJsonPath = path.join(projectRoot, 'package.json')
    
    if (!fs.existsSync(packageJsonPath)) {
      return 'npm run dev'
    }

    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'))
    
    if (packageJson.scripts?.dev) return 'npm run dev'
    if (packageJson.scripts?.start) return 'npm start'
    if (packageJson.scripts?.serve) return 'npm run serve'
    
    return 'npm run dev'
  } catch {
    return 'npm run dev'
  }
}

/**
 * Detect port from various config files
 */
export function detectPort(projectRoot: string): number {
  try {
    const fs = require('fs')
    const path = require('path')
    
    // Check .env file
    const envPath = path.join(projectRoot, '.env')
    if (fs.existsSync(envPath)) {
      const envContent = fs.readFileSync(envPath, 'utf8')
      const portMatch = envContent.match(/HERMIONE_PORT=(\d+)/)
      if (portMatch) {
        return parseInt(portMatch[1])
      }
    }
    
    // Check package.json for port in scripts
    const packageJsonPath = path.join(projectRoot, 'package.json')
    if (fs.existsSync(packageJsonPath)) {
      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'))
      const devScript = packageJson.scripts?.dev || ''
      const portMatch = devScript.match(/--port\s+(\d+)/)
      if (portMatch) {
        return parseInt(portMatch[1])
      }
    }
    
    return 3210 // Hermione's default
  } catch {
    return 3210
  }
}

/**
 * Example integration in agent loop:
 * 
 * // After tool execution
 * if (toolName === 'fs_edit' || toolName === 'fs_write') {
 *   const filesChanged = extractFilesFromToolCall(toolCall)
 *   const result = await autoVerifyAfterChanges({
 *     session,
 *     filesChanged,
 *     changesDescription: 'User changes description from context',
 *   })
 *   
 *   if (!result.success) {
 *     // Add verification message to response
 *     // Hermione can then decide to fix issues
 *   }
 * }
 * 
 * // On user command
 * if (userMessage.includes('verify') || userMessage.includes('test it')) {
 *   const report = await handleVerifyCommand(session)
 *   // Add report to response
 * }
 */
