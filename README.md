# Carve WYSIWYG

A hosted, static WYSIWYG editor for the [Carve](https://markup-carve.github.io/carve/)
markup language. This fills awesome-djot's "Sandboxes > WYSIWYG" gap for Carve.

## [Open the live Carve WYSIWYG editor →](https://markup-carve.github.io/carve-wysiwyg/)

The live sandbox supports rich structured insertion, visual attribute editing,
Carve lint feedback, source-normalization diffs, and side-by-side source and
HTML previews. No installation or account is required.

It is built from the markup-carve org's own assets:

- **carve-js** (`@markup-carve/carve`, Carve 0.2.5) is the reference
  parser/renderer and writer. It parses the document the editor loads, writes
  the edited tree back to Carve, and renders the preview pane.
- **carve-grammars** (0.2.11) supplies the Carve 0.2 Tiptap editor kit (`./tiptap`), the
  Carve, CSV and TSV highlighters and the diff styles; see
  [round-trip behavior](docs/round-trip.md).

## Layout

Three live panes:

1. **Editor** - a Tiptap editor on the carve-grammars kit, loaded from the engine's tree, plus a toolbar
   (bold, italic, underline, strike, highlight, superscript, subscript,
   inserted and deleted text, inline code, code block, headings 1-6,
   bullet/ordered/task list, blockquote, horizontal rule, hard break, link)
   wired to Tiptap commands using Carve's visual semantics. Each button's
   tooltip shows its Carve syntax and keyboard shortcut. The toolbar's right
   side holds the **Comments** show/hide toggle, **Document metadata**,
   **Insert structure**, and **Inspector**.
2. **Carve source** - read-only, regenerated on every edit by writing the
   editor's tree with carve-js `write`; plus an import box,
   a "Load Carve" button (Carve -> editor round trip), and an
   "Upgrade from Carve 0.1" button (see below).
3. **HTML preview** - the rendered HTML of the current Carve source, via
   carve-js.

The editor also provides a structured-insert palette (`Alt+Shift+K`) for
tables, definition lists, references and inline footnotes, figures, containers
and admonitions, line blocks, comments, citations, metadata, attributed blocks
and spans, and task items with an extended state;
a collapsible **Document metadata** card for common frontmatter fields and raw
YAML/TOML; a selection-aware attribute inspector, which also sets a task item's state
(`[ ]`, `[x]`, `[-]`, `[_]`, `[/]`, `[!]`, `[>]`, `[?]`); searchable heading targets;
live lint findings with source-range navigation; and an explicit
source-normalization diff. These controls generate Carve source, which the kit
loads like an imported document.
The **+ Row**, **− Row**, **+ Col** and **− Col** buttons edit pipe tables and
list tables alike. A pasted table with lists, several paragraphs or other blocks
in its cells becomes a list table (`::: list-table`), shown and edited as a
table. Anything in the editor that Carve source cannot hold is listed under
**Validation** as "Not saved as shown".
Text pasted from Word, Google Docs, LibreOffice or a web page goes through the
engine's HTML importer, so lists, checkboxes, captions, footnotes, cell alignment,
column widths in percent and image sizes are kept. The first row of a spreadsheet
copy becomes the header row. Colors, fonts, classes and page layout are left out, and so are ids
that no link in the pasted text leads to. Content that
Carve has no form for, such as a video, is listed as "Not pasted as shown".
Single fenced code blocks are available directly from the **Code block** toolbar
button with language and source fields; related multi-language examples remain
available as **Code group** in the structure palette. Preview fences provide
syntax highlighting, a language label, and a hover/focus copy action; the bundled
Carve highlighter is registered alongside common programming languages, with
carve-grammars' CSV and TSV definitions so a delimited table body shows its
separators and quoted fields.
The **Diagrams** palette group includes Mermaid, Graphviz, D2, PlantUML,
WaveDrom, ABC music, Vega-Lite, and Chart.js source blocks. Mermaid, Graphviz,
Vega-Lite and Chart.js render in the preview, each library loaded only when the
document holds such a fence. Graphviz output passes carve-js's SVG sanitizer,
and Vega-Lite gets a loader that fetches no external data. D2, PlantUML,
WaveDrom and ABC show their source: they demonstrate Carve's hydration elements
for hosts to connect to their own client or build-time renderer.

`::youtube[ID]` and `::vimeo[ID]` (or `:youtube[ID]` inside a paragraph) show
a "Load video" button in the preview. carve-js has no media-embed extension, so
the editor keeps the line as a block, and the preview contacts YouTube
(`youtube-nocookie.com`) or Vimeo (`dnt=1`) only after the click.
Inline and display TeX are available under **Math** and rendered with KaTeX in
the live preview.

**Upgrade from Carve 0.1** runs the carve-js 0.1 to 0.2 upgrade
(`@markup-carve/carve/upgrade`) on the import box and lists each row of its
report, such as `Line 4 · U-065: bare underline put in braces`. **Load upgraded
source** replaces the import box with the upgraded text and loads it; **Cancel**
leaves the source alone. When the upgrade rewrites nothing (a row that needs a
person) or cannot verify its output, only the rows are shown. The upgrade reads
every input as 0.1, so it runs only on request: on a 0.2 document it would
escape a `=` heading. The upgrade code loads the first time the button is used.

The **Comments** toggle shows how many comments the document holds (`%%` and
`%%%` comments), which the editor holds as plain-text comment blocks.

Visual/Source tabs are real keyboard- and touch-activatable controls. In edit
mode, tables show cell boundaries and selection clearly. The target pickers for
inline footnotes, cross-references and citations and the definition cards came
from the 0.1 Tiptap kit and have no 0.2 counterpart yet.
The built-in starter document deliberately exercises frontmatter, an
admonition, a captioned table, tabs, a cross-reference, and a footnote so the
hosted sandbox demonstrates these capabilities without setup.

## Keyboard shortcuts

`Mod` is Ctrl on Windows and Linux and Cmd on macOS.

| Action | Shortcut |
|--------|----------|
| Bold, italic, underline | `Mod+B`, `Mod+I`, `Mod+U` |
| Strike | `Mod+Shift+S` or `Mod+Shift+X` |
| Inline code | `Mod+E` |
| Highlight | `Mod+Shift+H` |
| Superscript, subscript | `Mod+.`, `Mod+,` |
| Insert, delete marks | `Mod+Shift+I`, `Mod+Shift+D` |
| Link | `Mod+Shift+K` |
| Heading 1-6 | `Mod+1` to `Mod+6` |
| Paragraph | `Mod+Alt+0` |
| Code block | `Mod+Shift+E` or `Mod+Alt+C` |
| Blockquote | `Mod+Shift+B` or `Mod+Shift+.` |
| Bullet, ordered, task list | `Mod+Shift+8`, `Mod+Shift+7`, `Mod+Shift+9` |
| Hard break | `Shift+Enter` |
| Clear formatting | `Mod+\` |
| Insert structure | `Alt+Shift+K` |

## Fidelity

An unedited document is written back byte for byte. Once it is edited, the
blocks the edit left alone keep their source and the edited ones are written by
the engine's writer; the kit keeps every 0.2 construct as structure. The source
pane and normalization diff make every rewrite explicit.

See [docs/round-trip.md](docs/round-trip.md) for what round-trips and what does
not.

## Development

Development, dependency-pin, testing, and deployment instructions live in
[docs/development.md](docs/development.md).
