/**
 * Context analyzer: detects when a file is ready for whole-file completion.
 * Checks for TODOs, empty functions, stubs, and validates context availability.
 */

export interface CompletionOpportunity {
  /** Whether the file is a good candidate for completion */
  score: number // 0-100
  /** Reasons why it's ready */
  reasons: string[]
  /** Missing context that blocks completion */
  blockers: string[]
  /** Whether we have enough context to proceed */
  ready: boolean
}

export interface FileContext {
  path: string
  language: string
  content: string
}

/**
 * Detect if a file is ready for whole-file completion
 */
export function detectCompletionOpportunity(ctx: FileContext): CompletionOpportunity {
  const reasons: string[] = []
  const blockers: string[] = []
  let score = 0

  const lines = ctx.content.split('\n')

  // Check for TODOs
  const todoCount = lines.filter(l => /\/\/\s*TODO|\/\*\s*TODO|\#\s*TODO/i.test(l)).length
  if (todoCount > 0) {
    reasons.push(`${todoCount} TODO${todoCount > 1 ? 's' : ''} found`)
    score += todoCount * 15
  }

  // Check for empty functions
  const emptyFunctions = detectEmptyFunctions(ctx.content, ctx.language)
  if (emptyFunctions > 0) {
    reasons.push(`${emptyFunctions} empty function${emptyFunctions > 1 ? 's' : ''}`)
    score += emptyFunctions * 20
  }

  // Check for type stubs
  const typeStubs = detectTypeStubs(ctx.content, ctx.language)
  if (typeStubs > 0) {
    reasons.push(`${typeStubs} type stub${typeStubs > 1 ? 's' : ''}`)
    score += typeStubs * 10
  }

  // Check for incomplete class implementations
  const incompleteMethods = detectIncompleteMethods(ctx.content, ctx.language)
  if (incompleteMethods > 0) {
    reasons.push(`${incompleteMethods} incomplete method${incompleteMethods > 1 ? 's' : ''}`)
    score += incompleteMethods * 15
  }

  // Validate imports (basic check - can be enhanced)
  const invalidImports = detectInvalidImports(ctx.content, ctx.language)
  if (invalidImports.length > 0) {
    blockers.push(`Unresolved imports: ${invalidImports.join(', ')}`)
    score -= 20
  }

  // Check if file is too small (might be a stub)
  const nonEmptyLines = lines.filter(l => l.trim() && !l.trim().startsWith('//')).length
  if (nonEmptyLines < 5) {
    reasons.push('File is a stub with minimal code')
    score += 10
  }

  // Check if file is too large (completion might be risky)
  if (nonEmptyLines > 500) {
    blockers.push('File is very large (>500 lines) - completion might be risky')
    score -= 30
  }

  // Minimum score threshold
  const ready = score >= 20 && blockers.length === 0

  return {
    score: Math.max(0, Math.min(100, score)),
    reasons,
    blockers,
    ready,
  }
}

/**
 * Detect empty function bodies
 */
function detectEmptyFunctions(content: string, language: string): number {
  if (language !== 'typescript' && language !== 'javascript') return 0

  // Match: function foo() { } or foo() { }
  const emptyFnRegex = /function\s+\w+\s*\([^)]*\)\s*\{\s*\}|(?:const|let|var)\s+\w+\s*=\s*\([^)]*\)\s*=>\s*\{\s*\}/g
  return (content.match(emptyFnRegex) || []).length
}

/**
 * Detect type stubs (interfaces, types with no properties)
 */
function detectTypeStubs(content: string, language: string): number {
  if (language !== 'typescript') return 0

  // Match: interface Foo { } or type Foo = { }
  const stubRegex = /(?:interface|type)\s+\w+\s*=?\s*\{\s*\}/g
  return (content.match(stubRegex) || []).length
}

/**
 * Detect incomplete class methods (methods with just comments or empty)
 */
function detectIncompleteMethods(content: string, language: string): number {
  if (language !== 'typescript' && language !== 'javascript') return 0

  let count = 0
  const lines = content.split('\n')
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // Match method declaration
    if (/^\s*(?:async\s+)?(\w+)\s*\([^)]*\)\s*\{?\s*$/.test(line)) {
      // Check if next few lines are empty or just comments/closing brace
      let isEmpty = true
      for (let j = i + 1; j < Math.min(i + 5, lines.length); j++) {
        const nextLine = lines[j].trim()
        if (nextLine && !nextLine.startsWith('//') && nextLine !== '}') {
          isEmpty = false
          break
        }
      }
      if (isEmpty) count++
    }
  }
  
  return count
}

/**
 * Detect invalid imports (basic check for relative paths that might not exist)
 */
function detectInvalidImports(content: string, language: string): string[] {
  if (language !== 'typescript' && language !== 'javascript') return []

  const invalid: string[] = []
  const lines = content.split('\n')
  
  for (const line of lines) {
    // Match: import ... from '...'
    const match = line.match(/import\s+.*from\s+['"](\.\.?\/[^'"]+)['"]/)
    if (match) {
      const importPath = match[1]
      // Basic heuristic: if it looks unusual, flag it
      if (importPath.includes('undefined') || importPath.includes('null')) {
        invalid.push(importPath)
      }
    }
  }
  
  return invalid
}

/**
 * Quick check: is this file worth showing the completion button for?
 */
export function shouldOfferCompletion(ctx: FileContext): boolean {
  const opportunity = detectCompletionOpportunity(ctx)
  return opportunity.ready && opportunity.score >= 30
}
