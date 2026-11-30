/**
 * Monaco inline completion provider for ghost-text code suggestions.
 * Waits for a typing pause, calls /api/code/complete, shows the result as grey text.
 * Tab accepts, Esc dismisses, typing cancels the in-flight request.
 */

import type * as Monaco from 'monaco-editor'

export interface InlineCompletionOptions {
  /** Milliseconds to wait after typing stops before requesting (default 400). */
  debounceMs?: number
  /** Editor language for the completion request. */
  language?: string
  /** File path for context. */
  path?: string
}

export class InlineCompletionProvider implements Monaco.languages.InlineCompletionsProvider {
  private abortController: AbortController | null = null
  private debounceTimer: NodeJS.Timeout | null = null
  private lastRequestId = 0
  private options: Required<InlineCompletionOptions>

  constructor(options: InlineCompletionOptions = {}) {
    this.options = {
      debounceMs: options.debounceMs ?? 400,
      language: options.language ?? 'plaintext',
      path: options.path ?? 'untitled',
    }
  }

  updateOptions(options: Partial<InlineCompletionOptions>) {
    Object.assign(this.options, options)
  }

  async provideInlineCompletions(
    model: Monaco.editor.ITextModel,
    position: Monaco.Position,
    context: Monaco.languages.InlineCompletionContext,
    token: Monaco.CancellationToken,
  ): Promise<Monaco.languages.InlineCompletions | undefined> {
    // Cancel previous request
    if (this.abortController) {
      this.abortController.abort()
      this.abortController = null
    }

    // Clear debounce timer
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }

    // Only trigger on typing, not on explicit invocation
    if (context.triggerKind !== 0 /* Automatic */) {
      return undefined
    }

    // Wait for typing pause
    const requestId = ++this.lastRequestId
    await new Promise((resolve) => {
      this.debounceTimer = setTimeout(resolve, this.options.debounceMs)
    })

    // Check if request is still relevant
    if (requestId !== this.lastRequestId || token.isCancellationRequested) {
      return undefined
    }

    try {
      // Get text before and after cursor
      const offset = model.getOffsetAt(position)
      const prefix = model.getValue().slice(0, offset)
      const suffix = model.getValue().slice(offset)

      // Create abort controller for this request
      this.abortController = new AbortController()

      // Call completion API
      const response = await fetch('/api/code/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: this.options.path,
          language: this.options.language,
          prefix,
          suffix,
        }),
        signal: this.abortController.signal,
      })

      // Check cancellation again
      if (requestId !== this.lastRequestId || token.isCancellationRequested) {
        return undefined
      }

      // 204 = nothing to suggest
      if (response.status === 204) {
        return undefined
      }

      if (!response.ok) {
        const err = await response.json().catch(() => ({}))
        console.warn('[autocomplete]', err.error || response.statusText)
        return undefined
      }

      const data = await response.json()
      if (!data.text) {
        return undefined
      }

      // Return the inline completion
      return {
        items: [
          {
            insertText: data.text,
            range: {
              startLineNumber: position.lineNumber,
              startColumn: position.column,
              endLineNumber: position.lineNumber,
              endColumn: position.column,
            },
          },
        ],
      }
    } catch (err: any) {
      // AbortError is expected when typing continues
      if (err.name !== 'AbortError') {
        console.warn('[autocomplete]', err)
      }
      return undefined
    }
  }

  freeInlineCompletions(): void {
    // No resources to free
  }

  dispose() {
    if (this.abortController) {
      this.abortController.abort()
      this.abortController = null
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  }
}
