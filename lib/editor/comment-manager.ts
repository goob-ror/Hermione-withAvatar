/**
 * Comment manager: handles rate limiting, deduplication, and voice synthesis
 * for Hermione's code review comments.
 */

import type { CodeComment } from './code-reviewer'

interface SpokenComment {
  message: string
  timestamp: number
}

export class CommentManager {
  private lastSpoken: SpokenComment[] = []
  private readonly MIN_SPEAK_INTERVAL_MS = 10_000 // 10 seconds between spoken comments
  private readonly DEDUPE_WINDOW_MS = 300_000 // 5 minutes to remember spoken comments

  /**
   * Check if we should speak this comment aloud
   */
  canSpeak(comment: CodeComment): boolean {
    if (!comment.shouldSpeak) return false

    const now = Date.now()

    // Rate limit: max 1 spoken comment per 10 seconds
    const recentSpoken = this.lastSpoken.filter(
      (s) => now - s.timestamp < this.MIN_SPEAK_INTERVAL_MS
    )
    if (recentSpoken.length > 0) return false

    // Dedupe: don't repeat the same message within 5 minutes
    const isDuplicate = this.lastSpoken.some(
      (s) => s.message === comment.message && now - s.timestamp < this.DEDUPE_WINDOW_MS
    )
    if (isDuplicate) return false

    return true
  }

  /**
   * Mark a comment as spoken (call after successfully speaking it)
   */
  markSpoken(comment: CodeComment): void {
    const now = Date.now()
    this.lastSpoken.push({
      message: comment.message,
      timestamp: now,
    })

    // Clean up old entries
    this.lastSpoken = this.lastSpoken.filter(
      (s) => now - s.timestamp < this.DEDUPE_WINDOW_MS
    )
  }

  /**
   * Reset all rate limits (useful when switching files or on user request)
   */
  reset(): void {
    this.lastSpoken = []
  }
}

/**
 * Convert comment to spoken text (remove technical jargon, make it conversational)
 */
export function commentToSpeech(comment: CodeComment): string {
  // Add severity prefix for critical issues
  const prefix = comment.severity === 'critical' ? 'Careful, sir. ' : ''
  
  // Clean up the message for speaking
  let spoken = comment.message
    .replace(/\b(null|undefined|NaN)\b/gi, (m) => m.toLowerCase())
    .replace(/`([^`]+)`/g, '$1') // Remove backticks
    .replace(/\bNPE\b/g, 'null pointer exception')
    .replace(/\bAPI\b/g, 'A P I')
    .replace(/\bURL\b/g, 'U R L')
    .replace(/\bHTML\b/g, 'H T M L')
    .replace(/\bCSS\b/g, 'C S S')
    .replace(/\bJSON\b/g, 'J S O N')
  
  return prefix + spoken
}

/**
 * Global instance for the current session
 */
export const commentManager = new CommentManager()
