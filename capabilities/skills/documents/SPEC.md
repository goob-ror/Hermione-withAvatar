# Document spec (JSON)

Everything is optional except `content`. Inline text in `text` fields understands
`**bold**`, `*italic*`, `` `code` `` and `[link text](https://…)`.

```json
{
  "output": "q4-report",                  // file name without extension (default: the spec's name)
  "outputDir": ".",                       // relative to the spec
  "page": { "size": "A4", "orientation": "portrait", "margins": { "top": 2.5, "bottom": 2.5, "left": 2.5, "right": 2.5 } },
                                          // size: A4 | Letter | Legal | A5; margins in cm
  "theme": {
    "font": "Calibri", "headingFont": "Calibri", "size": 11,          // body size in pt
    "color": "222222", "headingColor": "1F3864", "accent": "2E74B5",  // hex, no #
    "muted": "6B7280", "tableHeaderFill": "2E74B5", "tableHeaderText": "FFFFFF", "zebraFill": "F2F5FA",
    "lineSpacing": 1.15, "align": "left"                              // default paragraph alignment
  },
  "cover": { "title": "…", "subtitle": "…", "author": "…", "organization": "…", "date": "…" },
                                          // a title page with no header/footer
  "toc": { "title": "Contents", "depth": 3 },   // or true; filled in with page numbers by Word
  "header": { "left": "Report title", "center": "", "right": "Confidential", "line": true },
  "footer": { "left": "Company", "right": "Page {PAGE} of {PAGES}" },
                                          // {PAGE} / {PAGES} become live page numbers.
                                          // Either may be a plain string (left-aligned).
                                          // Default footer: "Page {PAGE} of {PAGES}" on the right.
  "numberHeadings": true,                 // 1. / 1.1 / 1.1.1 / 1.1.1.1
  "content": [ /* blocks, below */ ]
}
```

## Blocks

| type | fields |
|---|---|
| `heading` | `level` 1–4, `text`, `newPage` (level 1: start on a new page), `numbered` (false = no number) |
| `paragraph` | `text`, `align` (left \| center \| right \| justify) |
| `bullets` | `items`: strings, or `{ "text": "…", "items": [ … ] }` for nested lists (up to 5 levels) |
| `numbered` | same as bullets, numbered 1. / a. / i. |
| `table` | `headers` [..], `rows` [[..], ..], `widths` (% per column), `align` per column, `zebra` (default true), `caption` |
| `image` | `path` (relative to the spec), `width` (cm, default: natural size up to the text width), `caption` |
| `callout` | `kind` note \| tip \| warning \| important, `title` (optional), `text` |
| `quote` | `text`, `by` |
| `code` | `text` (multi-line, monospace) |
| `pageBreak` | — |
| `rule` | a horizontal line |
| `spacer` | `size` (lines, default 1) |

Tables and images are numbered automatically in captions ("Table 1: …", "Figure 1: …").
A table's header row repeats on every page it spans; rows never split across pages.

## Example

```json
{
  "output": "project-proposal",
  "cover": { "title": "Project Proposal", "subtitle": "Customer portal redesign", "author": "Hermione", "date": "December 2026" },
  "toc": true,
  "header": { "left": "Project Proposal", "right": "Draft" },
  "footer": { "left": "Example Co.", "right": "Page {PAGE} of {PAGES}" },
  "content": [
    { "type": "heading", "level": 1, "text": "Summary" },
    { "type": "paragraph", "text": "We propose a **12-week** redesign of the customer portal." },
    { "type": "callout", "kind": "important", "text": "Budget approval is needed by 15 January." },
    { "type": "heading", "level": 1, "text": "Plan", "newPage": true },
    { "type": "table", "headers": ["Phase", "Weeks", "Cost (USD)"], "widths": [50, 20, 30], "align": ["left", "center", "right"],
      "rows": [["Research", "2", "8,000"], ["Design", "4", "16,000"], ["Build", "6", "30,000"]], "caption": "Phases and cost" }
  ]
}
```
