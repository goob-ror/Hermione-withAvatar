/**
 * Context compression: intelligently summarizes conversation history
 * to maintain continuity while staying within token limits.
 */

import { completeText } from '@/lib/agent/complete'
import { mainModel } from '@/lib/agent/helpers'
import type { ChatMessage } from '@/lib/agent/types'

export interface CompressionResult {
  /** Compressed summary of old messages */
  summary: string
  /** Number of messages compressed */
  messagesCompressed: number
  /** Number of messages kept (recent) */
  messagesKept: number
  /** Original token estimate */
  tokensBeforeCompression: number
  /** Estimated tokens after compression */
  tokensAfterCompression: number
}

export interface CompressionConfig {
  /** Keep this many recent messages uncompressed */
  keepRecentCount: number
  /** Compress when context exceeds this token count */
  compressionThreshold: number
  /** Target token count after compression */
  targetTokens: number
}

const DEFAULT_CONFIG: CompressionConfig = {
  keepRecentCount: 20, // Keep last 20 messages (10 exchanges)
  compressionThreshold: 150_000, // 75% of 200k budget
  targetTokens: 50_000, // Compress old history to ~50k tokens
}

const COMPRESSION_PROMPT = `You are compressing Hermione's conversation history to preserve context continuity.

**Task:** Create a concise summary of this conversation that captures:
- Key decisions made
- Code changes and implementations completed
- Important facts, file paths, and configuration
- Ongoing tasks or next steps
- Problems solved and their solutions

**What to preserve:**
- File names, paths, function names mentioned
- Technical decisions (architecture choices, library selections)
- Bug fixes and their causes
- User preferences expressed
- Project context (what are we building?)

**What to discard:**
- Repetitive acknowledgments ("Okay", "Sure", "Let me...")
- Verbose explanations already acted upon
- Temporary errors that were fixed
- Tool call details (keep outcomes, not mechanics)

**Format:**
Write in third-person past tense, organized by topic. Be dense and factual.

Example:
"The user built a code editor with Monaco. Hermione implemented Phase 1 (file tree, tabs) and Phase 2 (autocomplete with Ollama qwen2.5-coder). Fixed TypeScript errors in components/CodeEditor.tsx. The project uses pnpm and Next.js 14."

---

**Messages to summarize:**
{{MESSAGES}}

---

**Summary:**`

/**
 * Compress conversation history intelligently
 */
export async function compressContext(
  messages: ChatMessage[],
  config: Partial<CompressionConfig> = {},
): Promise<CompressionResult> {
  const cfg = { ...DEFAULT_CONFIG, ...config }
  const model = mainModel()
  
  if (!model) {
    throw new Error('No main model configured for compression')
  }

  // Separate system message, recent messages, and old messages
  const systemMsg = messages.find(m => m.role === 'system')
  const nonSystemMessages = messages.filter(m => m.role !== 'system')
  
  if (nonSystemMessages.length <= cfg.keepRecentCount) {
    // Not enough messages to compress
    return {
      summary: '',
      messagesCompressed: 0,
      messagesKept: nonSystemMessages.length,
      tokensBeforeCompression: estimateTokens(messages),
      tokensAfterCompression: estimateTokens(messages),
    }
  }

  const recentMessages = nonSystemMessages.slice(-cfg.keepRecentCount)
  const oldMessages = nonSystemMessages.slice(0, -cfg.keepRecentCount)

  // Format old messages for compression
  const formattedMessages = oldMessages.map((msg, i) => {
    const role = msg.role === 'user' ? 'User' : 'Hermione'
    const content = msg.content
      ? typeof msg.content === 'string'
        ? msg.content
        : JSON.stringify(msg.content)
      : '(tool calls)'
    
    // Truncate very long messages
    const truncated = content.length > 1000 
      ? content.substring(0, 1000) + '... [truncated]'
      : content
    
    return `[${i + 1}] ${role}: ${truncated}`
  }).join('\n\n')

  const prompt = COMPRESSION_PROMPT.replace('{{MESSAGES}}', formattedMessages)

  try {
    const response = await completeText({
      system: 'You are a conversation summarizer. Create dense, factual summaries.',
      prompt,
      model: model.model,
      providerId: model.providerId,
      temperature: 0.3,
      timeoutMs: 60_000,
    })

    const summary = response.text.trim()
    const tokensBeforeCompression = estimateTokens(messages)
    const tokensAfterCompression = estimateTokens([
      ...(systemMsg ? [systemMsg] : []),
      { role: 'system' as const, content: `## Previous context (compressed)\n\n${summary}` },
      ...recentMessages,
    ])

    return {
      summary,
      messagesCompressed: oldMessages.length,
      messagesKept: recentMessages.length,
      tokensBeforeCompression,
      tokensAfterCompression,
    }
  } catch (err: any) {
    throw new Error(`Context compression failed: ${err.message}`)
  }
}

/**
 * Estimate token count for messages (rough heuristic: 1 token ≈ 4 chars)
 */
function estimateTokens(messages: ChatMessage[]): number {
  const totalChars = messages.reduce((sum, msg) => {
    const content = msg.content
      ? typeof msg.content === 'string'
        ? msg.content
        : JSON.stringify(msg.content)
      : ''
    return sum + content.length
  }, 0)
  
  return Math.ceil(totalChars / 4)
}

/**
 * Check if context needs compression
 */
export function needsCompression(
  messages: ChatMessage[],
  config: Partial<CompressionConfig> = {},
): boolean {
  const cfg = { ...DEFAULT_CONFIG, ...config }
  const tokens = estimateTokens(messages)
  return tokens >= cfg.compressionThreshold
}

/**
 * Apply compression result to messages array
 */
export function applyCompression(
  messages: ChatMessage[],
  compression: CompressionResult,
  config: Partial<CompressionConfig> = {},
): ChatMessage[] {
  const cfg = { ...DEFAULT_CONFIG, ...config }
  
  if (compression.messagesCompressed === 0) {
    return messages
  }

  const systemMsg = messages.find(m => m.role === 'system')
  const nonSystemMessages = messages.filter(m => m.role !== 'system')
  const recentMessages = nonSystemMessages.slice(-cfg.keepRecentCount)

  return [
    ...(systemMsg ? [systemMsg] : []),
    {
      role: 'system' as const,
      content: `## Previous context (compressed from ${compression.messagesCompressed} messages)\n\n${compression.summary}\n\n---\n\n*Recent conversation continues below:*`,
    },
    ...recentMessages,
  ]
}
