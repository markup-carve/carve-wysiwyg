/** Tables whose cells hold blocks, and what the editor says about content Carve cannot hold. */
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { carveToHtmlRaw } from '../src/carve-import';
import { createCarveEditor, editorToCarve, hasBlockCells, type SaveLoss } from '../src/editor';

let editor: Editor;
afterEach(() => editor.destroy());

function open(content: string): Editor {
  editor = createCarveEditor({ element: document.createElement('div'), content });
  return editor;
}

function paste(html: string): boolean {
  const event = { clipboardData: { getData: (type: string) => (type === 'text/html' ? html : '') } } as unknown as ClipboardEvent;
  return editor.view.someProp('handlePaste', handle => handle(editor.view, event, editor.state.selection.content())) ?? false;
}

const TABLE = '<table><tr><th>A</th><th>B</th></tr><tr><td><ul><li>x</li><li>y</li></ul></td><td>2</td></tr></table>';

describe('pasting a table with blocks in its cells', () => {
  it('keeps the list of a cell', () => {
    open('Start\n').commands.setTextSelection(6);
    expect(paste(TABLE)).toBe(true);
    const source = editorToCarve(editor);
    expect(source).toContain('::: list-table');
    expect(source).toContain('- - - x\n    - y\n  - 2');
    const preview = carveToHtmlRaw(source);
    expect(preview).toContain('<table');
    expect(preview.replace(/\s+/g, '')).toContain('<td><ul><li>x</li><li>y</li></ul></td>');
  });

  it('leaves a table with plain cells to the editor', () => {
    expect(hasBlockCells(TABLE.replace(/<ul>.*<\/ul>/, 'x'))).toBe(false);
    expect(hasBlockCells(TABLE.replace(/<ul>.*<\/ul>/, '<p>x</p>'))).toBe(false);
    expect(hasBlockCells('<ul><li>x</li></ul>')).toBe(false);
    expect(hasBlockCells(TABLE.replace(/<ul>.*<\/ul>/, '<p>x</p><p>y</p>'))).toBe(true);
    open('');
  });

  it('edits a cell of a list table in place', () => {
    const source = '{header-rows=1}\n::: list-table\n- - A\n  - B\n- - - x\n    - y\n  - 2\n:::\n';
    open(source);
    let at = -1;
    editor.state.doc.descendants((node, pos) => { if (node.text === 'y') at = pos + 1; });
    editor.commands.insertContentAt(at, '!');
    expect(editorToCarve(editor)).toBe(source.replace('- y', '- y!'));
  });
});

describe('content the source cannot hold', () => {
  it('is reported with the save', () => {
    open('|= A |\n| *a* b |\n');
    const doc = JSON.parse(JSON.stringify(editor.getJSON()).replace('"text":" b"', '"text":" b"}, {"type":"hardBreak"},{"type":"text","text":"c"'));
    editor.commands.setContent(doc);
    const losses: SaveLoss[] = [];
    editorToCarve(editor, losses);
    expect(losses.map(({ code }) => code)).toContain('structure-unspellable');
  });

  it('is not reported for a document that saves as shown', () => {
    open('|= A |\n| a |\n');
    const losses: SaveLoss[] = [];
    editorToCarve(editor, losses);
    expect(losses).toEqual([]);
  });
});
