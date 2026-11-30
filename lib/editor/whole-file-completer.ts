/**
 * Whole-file completer: generates complete file content using main model
 * and project context (related files, types, dependencies).
 */

import { completeText } from '@/lib/agent/complete'
import { mainModel } from '@/lib/agent/helpers'
import type { FileContext } from './context-analyzer'

export interface CompletionContext {
  /** The file to complete */
  file: FileContext
  /** Related files Hermione should read first */
  relatedFiles?: string[]
  /** Project root path */
  projectRoot?: string
}

export interface CompletionResult {
  /** The completed file content */
  content: string
  /** Model used for completion */
  model: string
  providerId: string
  /** Context files that were read */
  contextUsed: string[]
}

const COMPLETION_PROMPT = `You are Hermione, completing a code file for the operator.

**Task:** Complete this file by implementing all TODOs, empty functions, and stubs.

**Rules:**
- Keep existing code structure and style
- Implement missing functionality based on context
- Add proper error handling
- Use types from imports
- Write clean, production-ready code
- Add brief comments for complex logic only
- NO placeholders or additional TODOs

**Context provided:**
{{CONTEXT}}

**File to complete:** {{PATH}}
Language: {{LANGUAGE}}

\`\`\`{{LANGUAGE}}
{{CONTENT}}
\`\`\`

**Instructions:**
Reply with the COMPLETE file content, ready to replace the original. Include all existing code plus your implementations.`

/**
 * Complete a file using the main model
 */
export async function completeFile(ctx: CompletionContext): Promise<CompletionResult> {
  const model = mainModel()
  if (!model) {
    throw new Error('No main model configured')
  }

  // Gather context from related files
  const contextFiles: string[] = []
  let contextText = ''

  if (ctx.relatedFiles && ctx.relatedFiles.length > 0) {
    // In a real implementation, we'd use fs_read here via an API endpoint
    // For now, we'll note that context gathering happens
    contextText = ctx.relatedFiles.map(f => `- ${f} (available for reference)`).join('\n')
    contextFiles.push(...ctx.relatedFiles)
  } else {
    contextText = 'No related files found. Working from file content and imports.'
  }

  // Build the prompt
  const prompt = COMPLETION_PROMPT
    .replace('{{CONTEXT}}', contextText)
    .replace('{{PATH}}', ctx.file.path)
    .replace('{{LANGUAGE}}', ctx.file.language)
    .replace('{{CONTENT}}', ctx.file.content)
    .replace('{{LANGUAGE}}', ctx.file.language)

  try {
    const response = await completeText({
      system: 'You are Hermione, an expert code completion assistant. Write clean, complete, production-ready code.',
      prompt,
      model: model.model,
      providerId: model.providerId,
      temperature: 0.3,
      timeoutMs: 120_000, // 2 minutes for complex completions
    })

    // Extract code from response (handle markdown code blocks)
    let content = response.text
    const codeBlockMatch = content.match(/```[\w]*\n([\s\S]*?)\n```/)
    if (codeBlockMatch) {
      content = codeBlockMatch[1]
    }

    return {
      content: content.trim(),
      model: response.model,
      providerId: response.providerId,
      contextUsed: contextFiles,
    }
  } catch (err: any) {
    throw new Error(`File completion failed: ${err.message}`)
  }
}

/**
 * Find related files that should be read as context
 * (imports, same directory, related types)
 */
export function findRelatedFiles(file: FileContext): string[] {
  const related: string[] = []
  const lines = file.content.split('\n')

  // Extract import paths
  for (const line of lines) {
    const match = line.match(/import\s+.*from\s+['"](\.\.?\/[^'"]+)['"]/)
    if (match) {
      let importPath = match[1]
      
      // Resolve relative paths
      const fileDir = file.path.substring(0, file.path.lastIndexOf('/'))
      if (importPath.startsWith('./')) {
        importPath = `${fileDir}/${importPath.substring(2)}`
      } else if (importPath.startsWith('../')) {
        const parentDir = fileDir.substring(0, fileDir.lastIndexOf('/'))
        importPath = `${parentDir}/${importPath.substring(3)}`
      }

      // Add common extensions if missing
      if (!importPath.match(/\.(ts|tsx|js|jsx)$/)) {
        related.push(`${importPath}.ts`)
        related.push(`${importPath}.tsx`)
        related.push(`${importPath}/index.ts`)
      } else {
        related.push(importPath)
      }
    }
  }

  // Limit to top 5 most relevant files
  return [...new Set(related)].slice(0, 5)
}
