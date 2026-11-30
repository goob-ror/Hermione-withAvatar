/**
 * Generate beautiful, memorable session titles.
 * 
 * Instead of raw first message text like:
 * "can you help me build a login form with react and tailwind"
 * 
 * Generate titles like:
 * "Login Form with React"
 * "Debug Python Script"
 * "Analyze Sales Data"
 */

const COMMON_PATTERNS: Array<{ pattern: RegExp; template: (match: RegExpMatchArray) => string }> = [
  // "build/create/make X"
  { pattern: /(?:build|create|make|develop|implement)\s+(?:a|an)?\s*(.+?)(?:\s+(?:with|using|in)\s+(.+))?$/i, template: (m) => titleCase(m[1]) + (m[2] ? ` with ${titleCase(m[2])}` : '') },
  
  // "debug/fix X"
  { pattern: /(?:debug|fix|solve|resolve)\s+(.+)$/i, template: (m) => `Debug ${titleCase(m[1])}` },
  
  // "analyze/review X"
  { pattern: /(?:analyze|review|check|inspect)\s+(.+)$/i, template: (m) => `Analyze ${titleCase(m[1])}` },
  
  // "help me with X"
  { pattern: /(?:help|assist)(?:\s+me)?\s+(?:with|on)\s+(.+)$/i, template: (m) => titleCase(m[1]) },
  
  // "how to X"
  { pattern: /how\s+(?:do|can|to)\s+(?:i\s+)?(.+)$/i, template: (m) => titleCase(m[1]) },
  
  // "X in Y" or "X with Y"
  { pattern: /^(.+?)\s+(?:in|with|using)\s+(.+?)$/i, template: (m) => `${titleCase(m[1])} with ${titleCase(m[2])}` },
]

function titleCase(str: string): string {
  // Don't capitalize: a, an, the, in, on, with, using, for, to, of
  const lowercase = new Set(['a', 'an', 'the', 'in', 'on', 'with', 'using', 'for', 'to', 'of', 'and', 'or'])
  
  return str
    .trim()
    .split(/\s+/)
    .map((word, i) => {
      const clean = word.replace(/[^\w]/g, '')
      if (i > 0 && lowercase.has(clean.toLowerCase())) {
        return word.toLowerCase()
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .slice(0, 60) // Max 60 chars
}

function extractKeywords(text: string): string[] {
  // Remove common filler words
  const filler = /\b(please|can|could|would|should|help|me|i|my|the|a|an|just|really|very|some|any)\b/gi
  const cleaned = text.replace(filler, ' ').trim()
  
  // Extract meaningful words (3+ chars)
  return cleaned
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 5) // Top 5 keywords
}

export function generateSessionTitle(firstMessage: string, mode: 'chat' | 'code' | 'forge' = 'chat'): string {
  if (!firstMessage?.trim()) {
    return mode === 'forge' ? 'New Project' : mode === 'code' ? 'Code Session' : 'New Chat'
  }

  const text = firstMessage.trim().toLowerCase()
  
  // Try pattern matching first
  for (const { pattern, template } of COMMON_PATTERNS) {
    const match = text.match(pattern)
    if (match) {
      return template(match)
    }
  }
  
  // Fallback: extract keywords and title case
  const keywords = extractKeywords(text)
  if (keywords.length > 0) {
    return titleCase(keywords.join(' '))
  }
  
  // Last resort: truncate and title case the message
  return titleCase(firstMessage.slice(0, 60))
}

/**
 * Examples:
 * "can you help me build a login form with react and tailwind"
 * → "Login Form with React and Tailwind"
 * 
 * "debug my python script that's throwing errors"
 * → "Debug Python Script"
 * 
 * "how do i center a div in css"
 * → "Center a Div in CSS"
 * 
 * "analyze the sales data from last quarter"
 * → "Analyze Sales Data"
 * 
 * "make an api endpoint for user authentication"
 * → "API Endpoint with User Authentication"
 */
