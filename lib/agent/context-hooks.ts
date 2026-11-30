/**
 * Integration hooks for context persistence in the agent loop
 */

import type { Session } from './session'
import { getPersistenceManager, removePersistenceManager } from './context-persistence'
import { needsCompression } from './context-compression'

/**
 * Track activity in the session (call after each user message or tool execution)
 */
export function trackSessionActivity(session: Session) {
  const manager = getPersistenceManager(session)
  manager.trackActivity()
}

/**
 * Check if compression is needed and return a notification for Hermione to say
 */
export function checkCompressionNeeded(session: Session): string | null {
  const manager = getPersistenceManager(session)
  const check = manager.checkCompressionNeeded()
  
  return check.needed && check.message ? check.message : null
}

/**
 * Manually trigger compression (called from UI or when threshold is hit)
 */
export async function compressSession(session: Session) {
  const manager = getPersistenceManager(session)
  return await manager.compress()
}

/**
 * Save session immediately
 */
export function saveSession(session: Session) {
  const manager = getPersistenceManager(session)
  manager.save()
}

/**
 * Clean up when session is closed
 */
export async function closeSession(sessionId: string) {
  removePersistenceManager(sessionId)
}

/**
 * Before close: save and compress if needed
 */
export async function beforeCloseSession(session: Session) {
  const manager = getPersistenceManager(session)
  await manager.beforeClose()
}

/**
 * Check if we should notify user about upcoming compression
 */
export function shouldNotifyCompression(session: Session): boolean {
  return needsCompression(session.messages)
}
