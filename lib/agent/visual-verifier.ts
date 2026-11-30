/**
 * Visual Verifier: captures and analyzes UI using vision model
 */

import { completeText } from './complete'
import { mainModel } from './helpers'
import type { ChatMessage } from './types'

export interface VerificationResult {
  /** Whether the UI looks correct */
  passed: boolean
  /** Issues found (if any) */
  issues: string[]
  /** Positive observations */
  observations: string[]
  /** Suggested fixes (if issues found) */
  fixes: string[]
  /** Screenshot that was analyzed */
  screenshot?: string
}

const VERIFICATION_PROMPT = `You are Hermione, verifying that your code changes worked correctly.

**Task:** Analyze this screenshot of the application and determine if it matches the intended changes.

**What you implemented:**
{{CHANGES}}

**What to check:**
1. Layout matches the design (no broken UI, overlapping elements, missing components)
2. No visible errors in browser console or on page
3. Visual elements are properly styled (colors, spacing, fonts)
4. Interactive elements appear functional (buttons, inputs, etc.)
5. No "white screen of death" or blank page
6. Text is readable and properly formatted

**Output format:**
Reply with JSON:
{
  "passed": true/false,
  "issues": ["issue 1", "issue 2"],
  "observations": ["what looks good"],
  "fixes": ["suggested fix 1", "suggested fix 2"]
}

If everything looks perfect, set passed: true with empty issues array.
If you see any problems, set passed: false and list specific issues.`

/**
 * Verify UI by analyzing a screenshot
 */
export async function verifyVisual(params: {
  screenshotPath: string
  changesDescription: string
  url: string
}): Promise<VerificationResult> {
  const model = mainModel()
  
  if (!model) {
    throw new Error('No main model configured for verification')
  }

  try {
    // For now, we'll use a simplified approach since completeText expects string prompts
    // TODO: Extend completeText to support vision inputs with images
    const prompt = `Analyze this screenshot from ${params.url} and verify the implementation.

Changes made:
${params.changesDescription}

Screenshot path: ${params.screenshotPath}

Check for:
- Layout correctness
- No visible errors
- Proper styling
- Functional appearance

Reply with JSON: { "passed": true/false, "issues": [], "observations": [], "fixes": [] }`

    const response = await completeText({
      system: VERIFICATION_PROMPT.replace('{{CHANGES}}', params.changesDescription),
      prompt,
      model: model.model,
      providerId: model.providerId,
      temperature: 0.3,
    })

    // Extract JSON from response
    const jsonMatch = response.text.match(/\{[\s\S]*\}/)
    if (!jsonMatch) {
      console.warn('Visual verification returned no valid JSON')
      return {
        passed: false,
        issues: ['Could not parse verification response'],
        observations: [],
        fixes: [],
      }
    }

    const result = JSON.parse(jsonMatch[0])

    return {
      passed: result.passed || false,
      issues: result.issues || [],
      observations: result.observations || [],
      fixes: result.fixes || [],
      screenshot: params.screenshotPath,
    }
  } catch (err: any) {
    console.error('Visual verification failed:', err)
    return {
      passed: false,
      issues: [`Verification error: ${err.message}`],
      observations: [],
      fixes: [],
    }
  }
}

/**
 * Quick check: just verify no errors visible (no vision needed)
 */
export function quickCheckLogs(logs: string[]): { hasErrors: boolean; errors: string[] } {
  const errors: string[] = []
  
  const errorPatterns = [
    /Error:/i,
    /Failed to/i,
    /Cannot find/i,
    /Module not found/i,
    /Uncaught/i,
    /TypeError/i,
    /ReferenceError/i,
    /SyntaxError/i,
  ]

  for (const log of logs) {
    for (const pattern of errorPatterns) {
      if (pattern.test(log)) {
        errors.push(log.trim())
        break
      }
    }
  }

  return {
    hasErrors: errors.length > 0,
    errors: errors.slice(0, 5), // Max 5 errors
  }
}
