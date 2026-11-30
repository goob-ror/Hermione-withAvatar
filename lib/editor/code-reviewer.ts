/**
 * Code reviewer: analyzes code changes and generates inline comments
 * for bugs, risky patterns, and error handling gaps.
 */

import { completeText } from '@/lib/agent/complete'
import { mainModel } from '@/lib/agent/helpers'

export type CommentSeverity = 'critical' | 'warning' | 'info'

export interface CodeComment {
  line: number
  severity: CommentSeverity
  message: string
  /** Short title for the marker, full message on hover */
  title: string
  /** Whether this should be spoken aloud */
  shouldSpeak: boolean
}

export interface ReviewResult {
  comments: CodeComment[]
  /** The most important comment to speak, if any */
  primaryComment?: CodeComment
}

const REVIEWER_PROMPT = `You are Hermione's code review assistant. Analyze the code and identify issues.

Focus on:
- Bugs (null pointer, off-by-one, logic errors)
- Risky patterns (unhandled promises, missing error handling, resource leaks)
- Security issues (injection, auth bypass, exposed secrets)

Do NOT comment on:
- Code style or formatting
- Minor optimizations
- Subjective preferences

For each issue, provide:
- Line number (1-based)
- Severity: "critical" (bugs, security), "warning" (risky patterns), "info" (suggestions)
- Short title (max 5 words)
- Full message (1-2 sentences, conversational tone)
- shouldSpeak: true only for critical issues

Reply with JSON array:
[{"line": 10, "severity": "critical", "title": "Null pointer risk", "message": "This could crash if user is null. Add a null check before accessing user.name.", "shouldSpeak": true}]

If no issues found, reply with: []`

/**
 * Review code and generate inline comments
 */
export async function reviewCode(params: {
  filePath: string
  language: string
  content: string
  /** Changed lines for incremental review (optional) */
  changedLines?: { start: number; end: number }[]
}): Promise<ReviewResult> {
  const model = mainModel()
  if (!model) {
    return { comments: [] }
  }

  const context = params.changedLines
    ? `Focus on lines ${params.changedLines.map(r => `${r.start}-${r.end}`).join(', ')}`
    : 'Review the entire file'

  const userPrompt = `File: ${params.filePath}
Language: ${params.language}
${context}

\`\`\`${params.language}
${params.content}
\`\`\`

Analyze and return JSON array of issues.`

  try {
    const response = await completeText({
      system: REVIEWER_PROMPT,
      prompt: userPrompt,
      model: model.model,
      providerId: model.providerId,
      temperature: 0.3,
    })

    // Extract JSON from response
    const jsonMatch = response.text.match(/\[[\s\S]*\]/)
    if (!jsonMatch) {
      console.warn('Code reviewer returned no valid JSON')
      return { comments: [] }
    }

    const comments = JSON.parse(jsonMatch[0]) as CodeComment[]
    
    // Find the most critical comment to speak
    const primaryComment = comments
      .filter(c => c.shouldSpeak)
      .sort((a, b) => {
        // Critical > warning > info
        const severityOrder = { critical: 0, warning: 1, info: 2 }
        return severityOrder[a.severity] - severityOrder[b.severity]
      })[0]

    return { comments, primaryComment }
  } catch (err) {
    console.error('Code review failed:', err)
    return { comments: [] }
  }
}

/**
 * Quick lightweight check for obvious issues (runs faster than full review)
 */
export function quickLint(params: {
  language: string
  content: string
}): CodeComment[] {
  const comments: CodeComment[] = []
  const lines = params.content.split('\n')

  if (params.language === 'typescript' || params.language === 'javascript') {
    lines.forEach((line, idx) => {
      // Unhandled promise
      if (/await\s/.test(line) && !/{/.test(line) && !/try/.test(lines[Math.max(0, idx - 2)])) {
        const hasCatch = lines.slice(idx, Math.min(lines.length, idx + 5)).some(l => /catch/.test(l))
        if (!hasCatch) {
          comments.push({
            line: idx + 1,
            severity: 'warning',
            title: 'Unhandled promise',
            message: 'This async operation has no error handling. Wrap it in try-catch.',
            shouldSpeak: false,
          })
        }
      }

      // Console.log in production
      if (/console\.(log|debug)/.test(line) && !/\/\//.test(line)) {
        comments.push({
          line: idx + 1,
          severity: 'info',
          title: 'Debug log',
          message: 'Remove console.log before deploying to production.',
          shouldSpeak: false,
        })
      }
    })
  }

  return comments
}
