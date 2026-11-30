/**
 * Context persistence manager: handles auto-compression, storage, and restoration
 */

import type { Session } from './session'
import { persistSession } from './session'
import { compressContext, needsCompression, applyCompression, type CompressionResult } from './context-compression'

export interface CompressionState {
  /** Whether compression is currently running */
  isCompressing: boolean
  /** Last compression result */
  lastCompression?: CompressionResult
  /** Timestamp of last compression */
  lastCompressionTime?: number
  /** Whether user was asked to wait */
  userNotified: boolean
}

export interface PersistenceConfig {
  /** Auto-compress when idle for this many milliseconds */
  idleCompressionDelay: number
  /** Save to disk every N messages */
  saveInterval: number
  /** Enable auto-compression */
  autoCompress: boolean
}

const DEFAULT_CONFIG: PersistenceConfig = {
  idleCompressionDelay: 5 * 60 * 1000, // 5 minutes
  saveInterval: 5, // Save every 5 messages
  autoCompress: true,
}

/**
 * Context persistence manager for a session
 */
export class ContextPersistenceManager {
  private session: Session
  private config: PersistenceConfig
  private state: CompressionState
  private idleTimer: NodeJS.Timeout | null = null
  private lastActivityTime: number = Date.now()
  private messagesSinceLastSave: number = 0

  constructor(session: Session, config: Partial<PersistenceConfig> = {}) {
    this.session = session
    this.config = { ...DEFAULT_CONFIG, ...config }
    this.state = {
      isCompressing: false,
      userNotified: false,
    }
  }

  /**
   * Track activity (user message, tool call, etc.)
   */
  trackActivity() {
    this.lastActivityTime = Date.now()
    this.resetIdleTimer()
    this.messagesSinceLastSave++

    // Auto-save periodically
    if (this.messagesSinceLastSave >= this.config.saveInterval) {
      this.save()
      this.messagesSinceLastSave = 0
    }
  }

  /**
   * Check if compression is needed and return a notification message
   */
  checkCompressionNeeded(): { needed: boolean; message?: string } {
    if (!this.config.autoCompress) {
      return { needed: false }
    }

    if (needsCompression(this.session.messages)) {
      return {
        needed: true,
        message: 'Context is getting large. I should compress the conversation history to maintain performance. This will take a moment.',
      }
    }

    return { needed: false }
  }

  /**
   * Perform compression (can be called manually or by auto-trigger)
   */
  async compress(): Promise<CompressionResult> {
    if (this.state.isCompressing) {
      throw new Error('Compression already in progress')
    }

    this.state.isCompressing = true

    try {
      const result = await compressContext(this.session.messages)
      
      // Apply compression to session
      this.session.messages = applyCompression(this.session.messages, result)
      this.session.updatedAt = Date.now()

      // Update state
      this.state.lastCompression = result
      this.state.lastCompressionTime = Date.now()
      this.state.userNotified = false

      // Save compressed session
      this.save()

      return result
    } finally {
      this.state.isCompressing = false
    }
  }

  /**
   * Save session to disk
   */
  save() {
    try {
      persistSession(this.session)
    } catch (err) {
      console.error('Failed to save session:', err)
    }
  }

  /**
   * Reset idle timer (called on activity)
   */
  private resetIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
    }

    if (!this.config.autoCompress) return

    this.idleTimer = setTimeout(() => {
      this.onIdle()
    }, this.config.idleCompressionDelay)
  }

  /**
   * Called when session is idle
   */
  private async onIdle() {
    const timeSinceActivity = Date.now() - this.lastActivityTime

    // Double-check we're still idle
    if (timeSinceActivity < this.config.idleCompressionDelay) {
      return
    }

    // Check if compression is needed
    if (needsCompression(this.session.messages)) {
      try {
        await this.compress()
        console.log('Auto-compressed context during idle time')
      } catch (err) {
        console.error('Auto-compression failed:', err)
      }
    }
  }

  /**
   * Stop the manager and clean up
   */
  stop() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  /**
   * Get current compression state
   */
  getState(): CompressionState {
    return { ...this.state }
  }

  /**
   * Force save and compress before closing
   */
  async beforeClose() {
    // Save current state
    this.save()

    // Compress if needed
    if (needsCompression(this.session.messages)) {
      try {
        await this.compress()
        console.log('Compressed context before closing session')
      } catch (err) {
        console.error('Compression before close failed:', err)
      }
    }
  }
}

/**
 * Global registry of active managers (one per session)
 */
const MANAGERS = new Map<string, ContextPersistenceManager>()

/**
 * Get or create a persistence manager for a session
 */
export function getPersistenceManager(
  session: Session,
  config?: Partial<PersistenceConfig>,
): ContextPersistenceManager {
  let manager = MANAGERS.get(session.id)
  
  if (!manager) {
    manager = new ContextPersistenceManager(session, config)
    MANAGERS.set(session.id, manager)
  }

  return manager
}

/**
 * Remove a manager (call when session is closed)
 */
export function removePersistenceManager(sessionId: string) {
  const manager = MANAGERS.get(sessionId)
  if (manager) {
    manager.stop()
    MANAGERS.delete(sessionId)
  }
}

/**
 * Save and compress all active sessions (call on app shutdown)
 */
export async function shutdownAllManagers() {
  const promises = Array.from(MANAGERS.values()).map(m => m.beforeClose())
  await Promise.allSettled(promises)
  MANAGERS.clear()
}
