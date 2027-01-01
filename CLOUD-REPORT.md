# Report: newest Carve packages and pastes from a browser

Base: `3153cf1` (origin/main). Spec and clauses read from `markup-carve/carve` main, `1699cd06e`.

## What changed

1. **Packages.** `@markup-carve/carve` 0.2.3 to 0.2.5, `@markup-carve/carve-css` 0.2.2 to 0.2.3,
   `@markup-carve/carve-grammars` from a commit after 0.2.9 to the published 0.2.11. These are the newest versions on
   npm. The repository uses nothing from packagist and commits no bundle, so nothing was rebuilt into git.
   `node scripts/check-carve-pins.mjs --drift` now exits 0 without a warning.
2. **Only code.** A copy that is only inline code keeps its code mark.
3. **Code lines.** Lines of a `<pre>` that are spans with `display: block` no longer run together.
4. **Column widths.** Widths in percent are kept as `widths`. Chromium copies `25%` as `314.5px`, and the share is
   computed back from that. Widths that Carve cannot hold are listed under "Not pasted as shown".
5. **Footnotes.** Reference and note are joined by the fragment of the address. Notes go to the end of the document.
   A label that the document has already gets a suffix (`1-2`).
6. **Spreadsheets.** The first of several rows from Google Sheets, Excel or LibreOffice Calc becomes the header row.
   Cells pasted into an existing table stay as they are.
7. **Undo.** A paste is an undo step of its own. Before, undo also took text typed within half a second before it.

One existing test changed: `tests/table-cells.test.ts`, "is reported with the save". It used a line break in a table cell
as content that Carve cannot hold. The carve-js 0.2.4 changelog says: "A line break in a pipe table cell is written as a
continuation row ... A row whose breaks would add more than 10,000 empty cells gets spaces, with a report". The test now
uses such a row and expects the same report code. A new test covers the line break that is saved.

## Changelog lines

- The editor runs on carve-js 0.2.5, carve-grammars 0.2.11 and carve-css 0.2.3. A line break in a table cell saves.
- Inline code pasted on its own from a browser keeps its code mark.
- Pasted code whose lines are drawn as blocks keeps its lines.
- Pasted tables keep column widths in percent, and the editor lists the widths that Carve cannot hold.
- Footnotes pasted from a web page stay footnotes, and their notes go to the end of the document.
- The first row of cells copied from a spreadsheet becomes the header row.
- Undo after a paste keeps text that was typed right before it.

## Cases checked in real Chromium

Each page was served over http, selected with Ctrl+A, copied with Ctrl+C and pasted with Ctrl+V, into an empty document
and behind a text. Google Docs, Google Sheets, Excel and Calc were not available: their clipboard HTML was written by hand
and put on the clipboard. Output for the empty document, base first:

| Case | On the base | Now |
| --- | --- | --- |
| Computed styles as attributes | not present: `== Title`, `Some styled *bold* /it/ [link](https://x.test/a)` and `` `c` `` | same |
| Column widths in percent | lost: `\|= a \|= b \|` | `{widths=25,75}` above the table |
| Paragraph that is only code | lost: `npm ci` | `` `npm ci` `` |
| Space between two code spans | not present: `` `a` `b` `` | same |
| Footnote with full address | lost: link to the page and a list | `Text[^1] more.` and `[^1]: The note.` |
| `<pre>` with `<br>` | not present: each line on its own | same |
| `<pre>` with `display: block` spans | lost: `onetwo` | `one`, `two` on two lines |
| Google Docs bold as a whole | not present: `Plain *bold*`, `Two` | same |
| Spreadsheet without a header row | present: `\| Name \| Count \|` | `\|= Name \|= Count \|` |
| Undo of the paste alone | exact | exact |
| Undo after typing `abc` and pasting at once | wrong: `abc` went too | exact |

All 62 Chromium pastes (31 inputs, two places) undo to the same document and source.

## Tests

- `npm test` (as two shards): 30 files, 532 tests, all pass. On the base: 487 tests. New: 45.
- `npm run typecheck`: clean. `npm run build`: passes.
- `npm run check:pins`: passes. It was run without the token of this machine, which GitHub answers with 401.
- The repository has no lint command.
- Each fix has a test that failed before it, except the limit for `<col span>`: its test also passes without the limit.

Repro, the new tests with the old `src/paste.ts` and then with the new one:

```text
$ git checkout 3153cf1 -- src/paste.ts && npx vitest run tests/paste.test.ts
$ git checkout HEAD -- src/paste.ts && npx vitest run tests/paste.test.ts
     × a paragraph that is only code
     × code in a font without the generic name
     × keeps the lines of code with spans drawn as blocks
     × keeps column widths: percentages
     × keeps column widths: one for several columns
     × keeps column widths: the pixels of percentages
     × keeps column widths: the pixels of a percentage beside a free column
     × reads a limited number of spanned columns
     × reports column widths behind a free column
     × reports column widths of a table with blocks in its cells
     × keeps a footnote from GitHub
     × keeps a footnote from Carve or Pandoc
     × keeps a footnote with a link inside the page
     × keeps a footnote with an encoded address
     × keeps a footnote whose label is taken
     × keeps the label of a footnote that the paste replaces
     × puts the note of a footnote inside a paragraph at the end, and undoes both at once
     × puts the note of a footnote in a table cell at the end, and undoes both at once
     × puts the note of a footnote in a list at the end, and undoes both at once
     × keeps the note of a footnote when the paste is applied on trial first
     × puts code alone into the text at the caret
     × has its first row as the header: Google Sheets
     × has its first row as the header: Google Sheets with a bold first row
     × has its first row as the header: Excel
     × has its first row as the header: LibreOffice Calc
     × brings back the document with the text typed right before it: code
     × brings back the document with the text typed right before it: a footnote
     × brings back the document with the text typed right before it: a table with widths
     × brings back the document with the text typed right before it: lines of code
      Tests  29 failed | 112 passed (141)
      Tests  141 passed (141)
```

## Time

`pasteHTML` in Chromium, 128 KB of HTML, best of three runs, in ms. Base is the base with its old packages.

| Input | Base | Now |
| --- | --- | --- |
| Ordinary page | 164 | 172 |
| Paragraphs with footnotes | 149 | 104 |
| Repeated footnote sections | 158 | 228 |
| Repeated tables with widths | 160 | 202 |
| One table with many `<col>` | 16 | 19 |
| One table with many `<col span=1000>` | 14 | 18 |
| `<pre>` with block spans | 24 | 39 |
| One spreadsheet table | 392 | 412 |
| One code span | 49 | 49 |

The inputs that take longer now keep content that was dropped before.

## Output for the spec repository

All 1,322 `.crv` and `.md` files, base against the new packages: preview HTML, source written by the editor, lint reports.
Nothing throws. The paste code has no part in this, so every difference comes from the packages.

- **HTML, 1 file:** `spec/0.2/UPGRADING.md`, one quote after `=` now closes. carve-js 0.2.4: "A straight quote behind a
  colon or an equals sign closes when a space, the end of the text or closing punctuation follows".
- **Lint, 82 files:** 398 new `markdown-table-separator-row` reports, the new default rule of carve-js 0.2.4. No other
  code changed its count.
- **Written source, 43 files:** only backslashes differ, before HTML tags in text, before `~~~` and before one `*`.
  carve-js 0.2.4: "Text that five default lint rules report keeps exactly one escape", and the writer uses the rules of
  the parser for delimiters and line starts. The files, with changed lines:

- `docs/case-study/compatibility.md` (-1 +1)
- `docs/cheatsheet.md` (-4 +4)
- `docs/divergence-from-djot.md` (-3 +3)
- `docs/extensions.md` (-2 +2)
- `docs/include-files.md` (-1 +1)
- `docs/index.md` (-1 +1)
- `docs/terms.md` (-1 +1)
- `docs/upgrade-0-2.md` (-2 +2)
- `docs/upgrade-0-2/breaks.md` (-15 +15)
- `docs/upgrade-0-2/code.md` (-39 +39)
- `docs/upgrade-0-2/containers.md` (-40 +40)
- `docs/upgrade-0-2/escapes.md` (-40 +40)
- `docs/upgrade-0-2/footnotes.md` (-30 +30)
- `docs/upgrade-0-2/html.md` (-18 +18)
- `docs/upgrade-0-2/inline.md` (-37 +37)
- `docs/upgrade-0-2/lists.md` (-43 +43)
- `docs/upgrade-0-2/paragraphs.md` (-14 +14)
- `tests/fixtures/playground-upgrade/demo-0.1.crv` (-1 +1)
- `tests/upgrade-replay/examples/edge-cases/0462-include-directive-with-no-resolver-renders-literal.md` (-1 +1)
- `MAINTAINING.md` (-6 +6)
- `docs/blocks-and-attributes.md` (-1 +1)
- `docs/case-study/syntax.md` (-5 +6)
- `docs/dismissed-syntax.md` (-2 +2)
- `docs/extension-tutorial.md` (-11 +12)
- `docs/implementation-comparison-methodology.md` (-21 +21)
- `docs/includes.md` (-12 +12)
- `docs/playground.md` (-6 +6)
- `docs/snippets.md` (-6 +6)
- `docs/upgrade-0-2/attributes.md` (-28 +28)
- `docs/upgrade-0-2/cli.md` (-5 +5)
- `docs/upgrade-0-2/comments.md` (-35 +35)
- `docs/upgrade-0-2/descriptions.md` (-36 +36)
- `docs/upgrade-0-2/extensions.md` (-20 +20)
- `docs/upgrade-0-2/headings.md` (-9 +9)
- `docs/upgrade-0-2/includes.md` (-22 +22)
- `docs/upgrade-0-2/links.md` (-55 +55)
- `docs/upgrade-0-2/metadata.md` (-3 +3)
- `docs/upgrade-0-2/tables.md` (-49 +49)
- `docs/validation.md` (-2 +2)
- `docs/whats-new-0-2.md` (-1 +1)
- `spec/0.2/UPGRADING.md` (-12 +12)
- `spec/0.2/writer.md` (-10 +10)
- `tests/upgrade-replay/examples/edge-cases/0581-a-fence-that-leaves-a-closed-nested-item-opens-in-the-host-it-lands-in.md` (-2 +6)

## Points of the task that did not match

- The ticket names only the carve-grammars pin. carve-js and carve-css were behind as well.
- Computed styles, spaces between code spans, `<br>` in `<pre>` and Google Docs were already right on the base.
- Skipped as told: codex review, release PR, CI result, API edits.

## Still open

- **Column widths of a table with blocks in its cells** are left out and reported. The spec allows `widths` on a list
  table (C2-X-078), but the importer of carve-js drops them. This needs a fix in carve-js.
- **A width behind a column without one** has no spelling (C2-B-212: an empty entry makes the list invalid). It is reported.
- **Whole pixels.** A percentage that comes to whole pixels in every column, such as two halves of 1258px, looks like a
  width the page gave in pixels and is left out.
- **Widths on cells** instead of `<col>` are not read. The importer has no field for them.
- **Pages in a monospaced font.** Chromium writes the same HTML for a piece of plain text there as for inline code, so a
  single run of text from such a page is pasted as code.
- **Spreadsheet data without a header row** also gets its first row as the header; nothing in the copy tells them apart.
- **A reference copied without its note** stays a link to the page.
- **Links to a heading of the same page** keep the address of the page. This was not part of the task.

DONE
