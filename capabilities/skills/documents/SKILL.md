---
name: documents
description: Write and design Word documents (.docx) and PDFs — reports, proposals, letters, manuals — with a cover page, table of contents, headers and footers, page numbers, numbered headings, tables, lists, callouts and images. Use whenever the operator asks for a document, report or PDF file.
---

# Documents (.docx → .pdf)

> **The one rule:** every document — even a one-page memo — is built by
> `node {{SKILL_DIR}}/make-document.mjs <spec.json>`. Never write your own docx/PDF
> script (no `docx`, `python-docx`, `pdfkit`, HTML-to-PDF…), and never install a
> converter (`docx-pdf`, LibreOffice, Pandoc). Only this script's output shows up for
> the operator as a document card with a live PDF preview; anything else is invisible.

You describe the document as JSON; the tested script builds it. The hard parts (page-number fields, headers/footers, the cover without them, the table of contents, table headers repeating across pages) are solved in the script.

## Steps

1. **Plan.** Who reads it and why? Pick: cover or not, contents (for 3+ sections), header/footer text, page size (A4 unless the operator is in the US: Letter). Ask with `ask_user` only if something important is unclear (audience, length, language).
2. **Write the spec** with `fs_write` as a `.json` file in the folder where the document should end up (e.g. `reports/q4-report.json`). Read the format first: `skill_read documents SPEC.md`. Put images you need next to the spec.
   **Facts only.** Every name, number, version, URL, command, date and requirement must come from the operator, the files you read, or sources you checked. Never invent them to fill a section — no made-up version numbers, websites, CLI commands or system requirements. If you don't know something, leave it out or write it as a clearly marked placeholder (`[TBD: …]`) and say so when you hand it over. No filler, no lorem ipsum.
3. **Build it** with `shell_run`:
   `node {{SKILL_DIR}}/make-document.mjs <path to spec.json>`
   It writes `<name>.docx`, `<name>.pdf` (through Microsoft Word) and `<name>-preview/` (page-01.png … and sheet.png), and prints a JSON report: files, page count, the outline with the page each heading landed on, and warnings.
4. **Look at it** — always, before you say it's done: `image_view` on `<name>-preview/sheet.png` (all pages), then the individual pages that matter (`page-03.png` …). Check:
   - nothing is cut off, overflowing, or squeezed (tables, long words, images);
   - headings aren't stranded at the bottom of a page; chapters start where you meant (`newPage`);
   - the contents and page numbers look right; the cover has no header/footer;
   - the warnings list is empty.
5. **Fix and rebuild** by editing the spec (`fs_edit`) and running step 3 again. Two rounds at most for layout polish.
6. **Hand it over:** the .pdf and .docx paths, page count, and one line on what's inside. Mention anything you couldn't do.

## Good defaults
- Body 11 pt Calibri (or the operator's house font), headings in one accent colour; justify only long-form prose.
- Headings numbered (1, 1.1, 1.1.1) for reports; `"numberHeadings": false` for letters and short notes.
- Tables: a header row, `widths` that fit the content (numbers right-aligned via `align`), a caption. Long tables are fine — the header row repeats on every page.
- One idea per paragraph; bullets for lists of 3+; a callout for the one thing the reader must not miss.
- Letters and one-pagers: no cover, no contents, `"footer": false` or a simple one.

## If something fails
- "PDF/preview step failed … Microsoft Word": the .docx is still good and still shows as a card. Tell the operator the PDF needs Microsoft Word; don't try other converters or install anything.
- The script errors on your spec: read the message, fix the JSON (`fs_edit`), run it again. Don't switch to writing code.
- A block type it doesn't know is skipped and listed in `warnings` — check SPEC.md for the right name.
