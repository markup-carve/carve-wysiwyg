/** Tables whose cells hold blocks, and what the editor says about content Carve cannot hold. */
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { carveCommentCount, carveHeadingTargets, carveToHtmlRaw } from '../src/carve-import';
import { blockTableSource, createCarveEditor, editorToCarve, type SaveLoss } from '../src/editor';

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
    for (const cell of ['x', '<p>x</p>', '<div>x</div>', '<div><div>x</div></div>', 'a <b>c</b>']) expect(blockTableSource(TABLE.replace(/<ul>.*<\/ul>/, cell)), cell).toBeNull();
    expect(blockTableSource('<ul><li>x</li></ul>')).toBeNull();
    open('');
  });

  it.each(['<p>First</p><p>Second</p>', 'First<p>Second</p>', '<p>First</p><div>Second</div>', '<div><div>First</div><div>Second</div></div>', '<pre>First\nSecond</pre>'])('keeps the blocks of %s', cell => {
    open('Start\n').commands.setTextSelection(6);
    expect(paste(TABLE.replace(/<ul>.*<\/ul>/, cell))).toBe(true);
    expect(editorToCarve(editor)).toContain('::: list-table');
    expect(editorToCarve(editor)).not.toContain('First Second');
  });

  it('keeps a block with an id, which a link may lead to', () => {
    open('Start\n').commands.setTextSelection(6);
    paste(TABLE.replace(/<ul>.*<\/ul>/, '<div id="foo"><p>First</p><p>Second</p></div>'));
    expect(carveToHtmlRaw(editorToCarve(editor))).toContain('id="foo"');
  });

  it('leaves an empty cell to type in, which is no comment', () => {
    open('Start\n').commands.setTextSelection(6);
    paste(TABLE.replace('<td>2</td>', '<td></td>'));
    const types: string[] = [];
    editor.state.doc.descendants(node => { types.push(node.type.name); });
    expect(types).not.toContain('carveComment');
    expect(carveCommentCount(editorToCarve(editor))).toBe(0);
  });

  it('shows head rows and merged cells as such', () => {
    open('{header-rows=2}\n::: list-table\n- - A\n  - <\n- - B\n  - C\n- - ^\n  - D\n- - ^\n  - E\n:::\n');
    const text = (selector: string) => Array.from(editor.view.dom.querySelectorAll(selector), element => element.textContent);
    expect(text('.list-table-head')).toHaveLength(2);
    expect(text('.list-table-left')).toEqual(['<']);
    expect(text('.list-table-up')).toEqual(['^']);
  });

  it('offers a heading in a cell as a link target', () => {
    const source = '= Section\n\n::: list-table\n- - = Section\n  - b\n:::\n';
    const ids = carveHeadingTargets(source).map(({ id }) => id);
    expect(ids).toHaveLength(2);
    for (const id of ids) expect(carveToHtmlRaw(source)).toContain(`id="${id}"`);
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
