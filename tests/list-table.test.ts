/** Rows and columns of tables, and empty cells of list tables. Each case is source in, source out. */
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { carveToHtmlRaw } from '../src/carve-import';
import { carveToEditorDocument, createCarveEditor, editTable, editorToCarve, setCarveDocument } from '../src/editor';
import { inListTable, type TableEdit } from '../src/list-table';

let editor: Editor;
afterEach(() => editor.destroy());

function open(source: string, cell: string): Editor {
  editor = createCarveEditor({ element: document.createElement('div') });
  setCarveDocument(editor, carveToEditorDocument(source));
  let at = -1;
  editor.state.doc.descendants((node, pos) => { if (at < 0 && node.isText && node.text === cell) at = pos; });
  expect(at, `cell ${cell}`).toBeGreaterThan(-1);
  editor.commands.setTextSelection(at);
  return editor;
}

/** Rows of cells as a list table. */
const table = (rows: string[][], pairs = ''): string =>
  `${pairs ? `{${pairs}}\n` : ''}::: list-table\n${rows.map(cells => cells.map((cell, at) => `${at ? '  ' : '- '}- ${cell}\n`).join('')).join('')}:::\n`;

function edited(rows: string[][], pairs: string, cell: string, edit: TableEdit, typed = ''): string {
  open(table(rows, pairs), cell);
  expect(inListTable(editor.state)).toBe(true);
  expect(editTable(editor, edit)).toBe(true);
  if (typed) editor.view.dispatch(editor.state.tr.insertText(typed));
  const source = editorToCarve(editor);
  // What is saved loads as what is shown, and saves again unchanged.
  const shown = editor.getText();
  setCarveDocument(editor, carveToEditorDocument(source));
  expect(editor.getText()).toBe(shown);
  expect(editorToCarve(editor)).toBe(source);
  return source;
}

const GRID = [['a', 'b'], ['c', 'd'], ['e', 'f']];

describe('rows of a list table', () => {
  it.each([
    ['below a body row', GRID, 'header-rows=1', 'c', [['a', 'b'], ['c', 'd'], ['%%', '%%'], ['e', 'f']], 'header-rows=1'],
    ['below the last row', GRID, '', 'f', [...GRID, ['%%', '%%']], ''],
    ['below the last header row', GRID, 'header-rows=1', 'a', [['a', 'b'], ['%%', '%%'], ['c', 'd'], ['e', 'f']], 'header-rows=1'],
    ['between header rows', GRID, 'header-rows=2', 'a', [['a', 'b'], ['%%', '%%'], ['c', 'd'], ['e', 'f']], 'header-rows=3'],
    ['in the foot', GRID, 'footer-rows=1', 'e', [...GRID, ['%%', '%%']], 'footer-rows=2'],
    ['through a cell over two rows', [['a', 'b'], ['^', 'd']], '', 'b', [['a', 'b'], ['^', '%%'], ['^', 'd']], ''],
    ['below a cell over two rows', [['a', 'b'], ['^', 'd'], ['e', 'f']], '', 'a', [['a', 'b'], ['^', 'd'], ['%%', '%%'], ['e', 'f']], ''],
  ] as const)('are added %s', (_, rows, pairs, cell, expected, after) => {
    expect(edited(rows.map(r => [...r]), pairs, cell, 'addRow')).toBe(table(expected.map(r => [...r]), after));
  });

  it.each([
    ['a body row', GRID, 'header-rows=1', 'c', [['a', 'b'], ['e', 'f']], 'header-rows=1'],
    ['the header row', GRID, 'header-rows=1', 'a', [['c', 'd'], ['e', 'f']], ''],
    ['one of two header rows', GRID, 'header-rows=2', 'a', [['c', 'd'], ['e', 'f']], 'header-rows=1'],
    ['the last row', GRID, 'footer-rows=1', 'f', [['a', 'b'], ['c', 'd']], ''],
    ['the row where a cell over two rows starts', [['a', 'b'], ['^', 'd'], ['e', 'f']], '', 'b', [['a', 'd'], ['e', 'f']], ''],
  ] as const)('are deleted: %s', (_, rows, pairs, cell, expected, after) => {
    expect(edited(rows.map(r => [...r]), pairs, cell, 'deleteRow')).toBe(table(expected.map(r => [...r]), after));
  });
});

describe('columns of a list table', () => {
  it.each([
    ['right of the first', GRID, 'header-rows=1', 'c', [['a', '%%', 'b'], ['c', '%%', 'd'], ['e', '%%', 'f']], 'header-rows=1'],
    ['right of the last', GRID, '', 'd', [['a', 'b', '%%'], ['c', 'd', '%%'], ['e', 'f', '%%']], ''],
    ['through a merged cell', [['a', '<'], ['c', 'd']], '', 'c', [['a', '<', '<'], ['c', '%%', 'd']], ''],
    ['right of a merged cell', [['a', '<', 'b'], ['c', 'd', 'e']], '', 'a', [['a', '<', '%%', 'b'], ['c', 'd', '%%', 'e']], ''],
    ['with alignment and widths', GRID, 'aligns="left,right" widths="30,70"', 'a', [['a', '%%', 'b'], ['c', '%%', 'd'], ['e', '%%', 'f']], 'aligns=left,left,right widths=30,30,70'],
    ['between header columns', [['a', 'b', 'c']], 'header-cols=2', 'a', [['a', '%%', 'b', 'c']], 'header-cols=3'],
  ] as const)('are added %s', (_, rows, pairs, cell, expected, after) => {
    expect(edited(rows.map(r => [...r]), pairs, cell, 'addColumn')).toBe(table(expected.map(r => [...r]), after));
  });

  it.each([
    ['the first', GRID, 'header-rows=1', 'c', [['b'], ['d'], ['f']], 'header-rows=1'],
    ['the last', GRID, '', 'f', [['a'], ['c'], ['e']], ''],
    ['the start of a merged cell', [['a', '<', 'b'], ['c', 'd', 'e']], '', 'c', [['a', 'b'], ['d', 'e']], ''],
    ['the end of a merged cell', [['a', '<', 'b'], ['c', 'd', 'e']], '', 'd', [['a', 'b'], ['c', 'e']], ''],
    ['with alignment', GRID, 'aligns="left,right"', 'a', [['b'], ['d'], ['f']], 'aligns=right'],
    ['a header column', GRID, 'header-cols=1', 'a', [['b'], ['d'], ['f']], ''],
  ] as const)('are deleted: %s', (_, rows, pairs, cell, expected, after) => {
    expect(edited(rows.map(r => [...r]), pairs, cell, 'deleteColumn')).toBe(table(expected.map(r => [...r]), after));
  });
});

describe('a list table', () => {
  const T = (body: string, title = '') => `::: list-table${title}\n${body}:::\n`;
  it.each([
    ['edits the innermost table', '- - a\n  - | X | Y |\n    | v | w |\n- - c\n  - d\n', 'X', 'deleteRow', '- - a\n  - | v | w |\n- - c\n  - d\n'],
    ['reads a marked caret as content', '- - a\n  - b\n- - *^*\n  - d\n', 'a', 'deleteRow', '- - *^*\n  - d\n'],
    ['reads a code span as content', '- - a\n  - `<`\n- - c\n  - d\n', 'a', 'deleteColumn', '- - `<`\n- - d\n'],
    ['reads a caret below a wide cell as content', '- - a\n  - <\n- - ^\n  - d\n', 'a', 'deleteRow', '- - ^\n  - d\n'],
    ['keeps the header row when its first cell goes', '- -{header-row} a\n  - b\n- - c\n  - d\n', 'a', 'deleteColumn', '- -{header-row} b\n- - d\n'],
  ] as const)('%s', (_, body, cell, edit, expected) => {
    open(T(body), cell);
    expect(editTable(editor, edit)).toBe(true);
    expect(editorToCarve(editor)).toBe(T(expected));
  });

  it.each([
    ['a header row starts a body', '- - a\n  - b\n- -{header-row} c\n  - ^\n- - e\n  - f\n', 'a', 'deleteRow', '- -{header-row} c\n  - ^\n- - e\n  - f\n'],
    ['a row above it would make it a mark', '- - a\n  - <\n- - ^\n  - d\n', 'a', 'addRow', '- - a\n  - <\n- - %%\n  - %%\n- - !`^`\n  - d\n'],
    ['the wide cell above it gets narrow', '- - a\n  - <\n- - ^\n  - d\n', 'd', 'deleteColumn', '- - a\n- - !`^`\n'],
  ] as const)('keeps a caret as text where %s', (_, body, cell, edit, expected) => {
    open(T(body), cell);
    const shown = (source: string) => (carveToHtmlRaw(source).match(/\^/g) ?? []).length;
    expect(shown(T(body))).toBe(1);
    expect(editTable(editor, edit)).toBe(true);
    expect(editorToCarve(editor)).toBe(T(expected));
    expect(shown(T(expected))).toBe(1);
  });

  it('keeps a merge beside a caret that has to become literal text', () => {
    open(T('- - a\n  - <\n- - ^\n  - <\n'), 'a');
    editTable(editor, 'addRow');
    expect(editorToCarve(editor)).toBe(T('- - a\n  - <\n- - %%\n  - %%\n- - !`^`\n  - <\n'));
  });

  it.each(['***', '%% note'])('does not select %s, which typing would replace', block => {
    open(T(`- - a\n- - ${block}\n`), 'a');
    editTable(editor, 'deleteRow');
    expect(editor.view.dom.querySelectorAll('.list-table-bare')).toHaveLength(1);
    editor.view.dispatch(editor.state.tr.insertText('N'));
    expect(editorToCarve(editor)).toContain(block);
    expect(editorToCarve(editor)).toContain('N');
  });

  it('puts the cursor in the text of a cell that starts with a list', () => {
    open(T('- - a\n  - b\n- - c\n  - - x\n    - y\n'), 'b');
    editTable(editor, 'deleteRow');
    editor.view.dispatch(editor.state.tr.insertText('N'));
    expect(editorToCarve(editor)).toBe(T('- - c\n  - - Nx\n    - y\n'));
  });

  it('does not join a caret across row groups', () => {
    expect(edited([['a', 'b'], ['c', '^']], 'header-rows=1', 'a', 'deleteRow')).toBe(table([['c', '^']]));
  });

  it('edits a table with a title and keeps its other attributes', () => {
    open(`{foo=""}\n${T('- - a\n  - b\n', ' "Test"')}`, 'a');
    expect(editTable(editor, 'addColumn')).toBe(true);
    const source = editorToCarve(editor);
    expect(source).toContain('foo');
    expect(source).toContain('"Test"\n- - a\n  - %%\n  - b\n');
  });

  it.each([
    ['deleteColumn', 'b', [['aN'], ['c']]],
    ['deleteRow', 'd', [['a', 'bN']]],
    ['addRow', 'b', [['a', 'b'], ['%%', 'N'], ['c', 'd']]],
  ] as const)('keeps the cursor in the table after %s', (edit, cell, expected) => {
    open(`${table([['a', 'b'], ['c', 'd']])}\nAfter\n`, cell);
    editTable(editor, edit);
    const { $from } = editor.state.selection;
    editor.view.dispatch(editor.state.tr.insertText('N', $from.end()));
    expect(editorToCarve(editor)).toBe(`${table(expected.map(r => [...r]))}\nAfter\n`);
  });

  it('puts the cursor beside a cell that goes on from above', () => {
    expect(edited([['a', 'b'], ['^', 'd']], '', 'b', 'addRow', 'N')).toBe(table([['a', 'b'], ['^', 'N'], ['^', 'd']]));
  });

  it('puts the cursor in the new cell', () => {
    expect(edited(GRID, '', 'c', 'addColumn', 'N')).toBe(table([['a', '%%', 'b'], ['c', 'N', 'd'], ['e', '%%', 'f']]));
    editor.destroy();
    expect(edited(GRID, '', 'c', 'addRow', 'N')).toBe(table([['a', 'b'], ['c', 'd'], ['N', '%%'], ['e', 'f']]));
  });

  it('keeps its last row and column', () => {
    open(table([['a']]), 'a');
    const before = editorToCarve(editor);
    editTable(editor, 'deleteRow');
    editTable(editor, 'deleteColumn');
    expect(editorToCarve(editor)).toBe(before);
  });

  it('keeps the place of a cell whose text is deleted', () => {
    open(table(GRID), 'c');
    const { from } = editor.state.selection;
    editor.view.dispatch(editor.state.tr.delete(from, from + 1));
    const source = editorToCarve(editor);
    expect(source).toBe(table([['a', 'b'], ['%%', 'd'], ['e', 'f']]));
    expect(carveToHtmlRaw(source).replace(/\s+/g, '')).toContain('<tr><td></td><td>d</td></tr>');
  });

  it('undoes an edit in one step', () => {
    open(table(GRID, 'header-rows=1'), 'a');
    const before = editor.getJSON();
    editTable(editor, 'deleteRow');
    editor.commands.undo();
    expect(editor.getJSON()).toEqual(before);
  });
});

describe('a pipe table', () => {
  it.each([
    ['addRow', '|= a |= b |\n| c | d |\n| | |\n| e | f |\n'],
    ['deleteRow', '|= a |= b |\n| e | f |\n'],
    ['addColumn', '|= a |= |= b |\n| c | | d |\n| e | | f |\n'],
    ['deleteColumn', '|= b |\n| d |\n| f |\n'],
  ] as const)('takes %s too', (edit, expected) => {
    open('|= a |= b |\n| c | d |\n| e | f |\n', 'c');
    expect(editTable(editor, edit)).toBe(true);
    expect(editorToCarve(editor)).toBe(expected);
  });
});
