# Changelog

## [Unreleased]

The editor now follows the current Carve grammar and engine for document import and preview.

### Breaking

- The editor runs on Carve 0.2, with carve-js 0.2.3, a carve-grammars commit after 0.2.9 and carve-css 0.2.2. Source loads into Tiptap through the carve-grammars 0.2 Tiptap kit and is written back through the engine's writer, so divs, admonitions, tabs, figures, captions, definition lists, line blocks, math, footnotes and comments keep their structure after an edit. A node the kit has no editable form for stays an atom and is written back unchanged (see `docs/round-trip.md`).
- The starter document and the structure recipes use 0.2 spellings: braced underline, strike and highlight, `{-old-}{+new+}` for a substitution, `:::: tabs` around `::: tab "Title"`, and `:cite[key]` with a references block for a citation.

### Fixes

- Every toolbar command saves on the whole document: a heading, quote, list or code block over everything no longer stops the Carve source from updating, and an empty heading or a footnote inside the selection no longer does either (carve-grammars Tiptap kit).
- Undo no longer brings back the document that was open before the last import.
- Editing keeps more of the source and no longer fails to save: Enter at a line end of a multi-line paragraph, a paragraph with an abbreviation, and a heading turned into a paragraph now save; an edited `#` heading stays `#`, and an edited numbered list keeps its numbers instead of turning into `.` markers (carve-grammars Tiptap kit).
- Table spans and wrapped attributes follow the current grammar and engine behavior in the editor (#48).
- A table row whose cells all continue the row above (`| ^ | ^ |`) no longer locks the table in the editor (carve-grammars Tiptap kit).
- Captioned `{.diff}` fences now render as diffs in the editor and the preview (#80).
- The table recipe and the starter document write cell alignment in braces (`|={<}`, `|={>}`), so they round-trip unchanged (#82).
- The starter table's span row fills every column (#81).
- Task checkboxes in the editor match the preview's checked state, and checks stay legible in the dark preview (#73, #76).
- Task lists, tab bars, document metadata, inline comments and table alignment are styled in the editor again, and the comment count shows as soon as a document loads.
- The starter document uses the 0.2 citation syntax.

### Improvements

- Toolbar buttons align the table column at the cursor left, center or right. New rows and columns keep the alignment.
- Graphviz, Vega-Lite and Chart.js fences render in the preview, loaded on demand like Mermaid. Graphviz output is sanitized, and Vega-Lite fetches no external data.
- `::youtube[ID]` and `::vimeo[ID]` show a click-to-load player in the preview; nothing is requested from the provider before the click.
- Tiptap moves to 3.35. The front matter split uses the engine's `stringOffsetOfByte` in place of a local copy.
- Highlighted Carve source colors a heading right below an attribute line, closes a code block at an indented fence, and leaves an include written inside a text line plain (carve-grammars highlight.js grammar).
- The lint panel labels Hint findings and shows them muted instead of in the error color (#82).
- Table boundaries, headers, alignment, spans and continuation markers get separate colors in code blocks and the preview (#77).
- The starter document shows every task state and a table marker example, with a light theme option (#79).

**Full Changelog**: https://github.com/markup-carve/carve-wysiwyg/compare/0.1.0...HEAD

## [0.1.0] - 2026-10-24

The first carve-wysiwyg release provides a hosted editor with live Carve source and HTML preview. It supports round trips through the Carve AST and common document structures.

### Improvements

- Edit Carve structures and inline marks with a palette, toolbar, attribute inspector, metadata controls, and source fallback (#11, #63, #64).
- Import Carve into the editor and regenerate source and preview as the document changes (#11).
- Preview code, math, diagrams, task lists, tables, and Carve syntax with the bundled grammar and styles (#65, #66, #67, #70).

**Full Changelog**: https://github.com/markup-carve/carve-wysiwyg/compare/112f593e323619a4833b733871e2a70d66809f39...0.1.0
