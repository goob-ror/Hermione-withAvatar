/**
 * Monaco editor integration for Hermione's code comments.
 * Displays inline markers, hover tooltips, and manages decorations.
 */

import type * as Monaco from 'monaco-editor'
import type { CodeComment } from './code-reviewer'

export class MonacoCommentProvider {
  private editor: Monaco.editor.IStandaloneCodeEditor
  private monaco: typeof Monaco
  private decorations: string[] = []

  constructor(editor: Monaco.editor.IStandaloneCodeEditor, monaco: typeof Monaco) {
    this.editor = editor
    this.monaco = monaco
  }

  /**
   * Display comments as inline decorations (markers in the gutter)
   */
  setComments(comments: CodeComment[]): void {
    // Clear previous decorations
    this.decorations = this.editor.deltaDecorations(this.decorations, [])

    // Add new decorations
    const newDecorations = comments.map((comment) => ({
      range: new this.monaco.Range(comment.line, 1, comment.line, 1),
      options: {
        isWholeLine: false,
        glyphMarginClassName: `hermione-comment-glyph ${comment.severity}`,
        glyphMarginHoverMessage: {
          value: this.formatHoverMessage(comment),
        },
        minimap: {
          color: this.getMinimapColor(comment.severity),
          position: this.monaco.editor.MinimapPosition.Inline,
        },
      },
    }))

    this.decorations = this.editor.deltaDecorations([], newDecorations)
  }

  /**
   * Clear all comment decorations
   */
  clearComments(): void {
    this.decorations = this.editor.deltaDecorations(this.decorations, [])
  }

  /**
   * Format comment for hover tooltip
   */
  private formatHoverMessage(comment: CodeComment): string {
    const icon = {
      critical: '🔴',
      warning: '⚠️',
      info: 'ℹ️',
    }[comment.severity]

    return `${icon} **${comment.title}**\n\n${comment.message}\n\n*— Hermione*`
  }

  /**
   * Get minimap color for severity
   */
  private getMinimapColor(severity: CodeComment['severity']): string {
    return {
      critical: '#ff4444',
      warning: '#ffaa00',
      info: '#4488ff',
    }[severity]
  }
}

/**
 * CSS styles for comment glyphs (inject into page)
 */
export const COMMENT_STYLES = `
.hermione-comment-glyph {
  display: flex !important;
  align-items: center;
  justify-content: center;
  width: 16px !important;
  height: 16px !important;
  border-radius: 50%;
  cursor: pointer;
  font-size: 10px;
  font-weight: bold;
  color: white;
}

.hermione-comment-glyph.critical {
  background: #ff4444;
}

.hermione-comment-glyph.critical::before {
  content: '!';
}

.hermione-comment-glyph.warning {
  background: #ffaa00;
}

.hermione-comment-glyph.warning::before {
  content: '⚠';
}

.hermione-comment-glyph.info {
  background: #4488ff;
}

.hermione-comment-glyph.info::before {
  content: 'i';
}
`
