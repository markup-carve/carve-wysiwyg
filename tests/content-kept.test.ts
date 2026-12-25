/** Content that edits, inserts and pastes used to drop or move without a word. */
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { recipeById } from '../src/authoring';
import { applyInspectedAttributes, carveToEditorDocument, createCarveEditor, editorToCarve, insertCarve, setCarveDocument } from '../src/editor';

let editor: Editor;
afterEach(() => editor.destroy());

function open(source: string): Editor {
  editor = createCarveEditor({ element: document.createElement('div') });
  setCarveDocument(editor, carveToEditorDocument(source));
  return editor;
}
function at(text: string, behind = false): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => { if (found < 0 && node.text?.includes(text)) found = pos + node.text.indexOf(text) + (behind ? text.length : 0); });
  expect(found, text).toBeGreaterThan(-1);
  return found;
}
const select = (text: string): boolean => editor.commands.setTextSelection({ from: at(text), to: at(text, true) });
function paste(data: Record<string, string>): string {
  const clipboardData = new DataTransfer();
  for (const [type, value] of Object.entries(data)) clipboardData.setData(type, value);
  editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  return editorToCarve(editor);
}

describe('list numbers', () => {
  it.each([[1, '1. A\n2. B\n'], [0, '{start=0}\n. A\n. B\n'], [-1, '3. A\n4. B\n'], [1_000_000_000, '3. A\n4. B\n']])('start %i', (start, expected) => {
    open('3. A\n4. B\n').commands.setTextSelection(at('A'));
    applyInspectedAttributes(editor, { fields: { start } });
    expect(carveToEditorDocument(editorToCarve(editor)).content).toEqual(carveToEditorDocument(expected).content);
  });
});

describe('emptied cells of a list table keep their column', () => {
  it('with a space in it', () => {
    open('{header-rows=1}\n::: list-table\n- - Item\n  - Price\n  - Qty\n- - Apple\n  - 10\n  - 3\n:::\n');
    select('10');
    expect(paste({ 'text/plain': ' ' })).toContain('- - Apple\n  - %%\n  - 3\n');
  });
  it('in a row of tasks', () => {
    open('::: list-table\n- - [x] A\n  - [x] B\n- - C\n  - D\n:::\n');
    select('A');
    editor.commands.deleteSelection();
    const source = editorToCarve(editor);
    expect(source).toContain('- - [x] %%\n  - [x] B\n');
    setCarveDocument(editor, carveToEditorDocument(source));
    expect(editorToCarve(editor)).toBe(source);
    expect(editor.getText()).not.toContain('%');
  });
});

it.each(['[ ](u)', '[ ]{.x}', '` `'])('a list table cell with %s keeps it', cell => {
  const source = `::: list-table\n- - a\n  - ${cell}\n- - c\n  - d\n:::\n`;
  open(source);
  editor.view.dispatch(editor.state.tr.insertText('x', at('a')));
  expect(editorToCarve(editor)).toBe(source.replace('- a', '- xa'));
});

describe('pastes', () => {
  it('take the plain text of HTML without content', () => {
    open('LeftKEEPright\n');
    select('KEEP');
    expect(paste({ 'text/html': '<span aria-label="check"></span>', 'text/plain': '✓' })).toBe('Left✓right\n');
  });
  it('keep the selection when there is nothing at all', () => {
    open('LeftKEEPright\n');
    select('KEEP');
    expect(paste({ 'text/html': '<span></span>' })).toBe('LeftKEEPright\n');
  });
  const tasks = '<ul><li><input type="checkbox" checked>milk</li><li><input type="checkbox">bread</li></ul>';
  it.each([
    ['- [ ] Buy\n', '- [ ] Buy\n- [x] milk\n- [ ] bread\n'],
    ['- [ ] Buy\n- [ ] End\n', '- [ ] Buy\n- [x] milk\n- [ ] bread\n- [ ] End\n'],
  ])('keep the state of tasks in a list: %j', (source, expected) => {
    open(source).commands.setTextSelection(at('Buy', true));
    expect(paste({ 'text/html': tasks, 'text/plain': 'milk' })).toBe(expected);
  });
  it.each([
    ['at the start of', 0, 0, '- [x] milk\n- [ ] bread\n- [x] Buy\n  - [ ] Sub\n'],
    ['into', 1, 1, '- [x] B\n- [x] milk\n- [ ] bread\n- [x] uy\n  - [ ] Sub\n'],
    ['over a part of', 0, 2, '- [x] milk\n- [ ] bread\n- [x] y\n  - [ ] Sub\n'],
  ])('put tasks pasted %s a task beside it', (_where, from, to, expected) => {
    open('- [x] Buy\n  - [ ] Sub\n');
    editor.commands.setTextSelection({ from: at('Buy') + from, to: at('Buy') + to });
    expect(paste({ 'text/html': tasks, 'text/plain': 'milk' })).toBe(expected);
    editor.commands.undo();
    expect(editorToCarve(editor)).toBe('- [x] Buy\n  - [ ] Sub\n');
  });
  it('keep the state of both halves of a task', () => {
    open('- [>] Buy\n').commands.setTextSelection(at('Buy') + 1);
    expect(paste({ 'text/html': tasks, 'text/plain': 'milk' })).toBe('- [>] B\n- [x] milk\n- [ ] bread\n- [>] uy\n');
  });
  it('keep a heading in a task that tasks are pasted into', () => {
    open('- [x] == Buy\n').commands.setTextSelection(at('Buy') + 1);
    const source = paste({ 'text/html': tasks, 'text/plain': 'milk' });
    for (const kept of ['== B', '[x] milk', '[ ] bread', 'uy']) expect(source).toContain(kept);
  });
  it('put tasks in place of an empty one', () => {
    open('- [ ] Buy\n').commands.setTextSelection(at('Buy', true));
    select('Buy');
    editor.commands.deleteSelection();
    expect(paste({ 'text/html': tasks, 'text/plain': 'milk' })).toBe('- [x] milk\n- [ ] bread\n');
  });
  it('keep the list of tasks copied whole', () => {
    open('{#todos}\n4. [x] a\n5. [ ] b\n').commands.selectAll();
    const { dom, text } = editor.view.serializeForClipboard(editor.state.selection.content());
    editor.destroy();
    open('- [ ] Buy\n').commands.setTextSelection(at('Buy', true));
    const source = paste({ 'text/html': dom.innerHTML, 'text/plain': text });
    expect(source).toMatch(/\{#todos start=4\}\n +\. \[x\] a\n/);
  });
  it('keep tasks inside the cell of a list table', () => {
    open('::: list-table\n- - [ ] Buy\n  - [ ] Tea\n- - c\n  - d\n:::\n').commands.setTextSelection(at('Buy', true));
    const source = paste({ 'text/html': tasks, 'text/plain': 'milk' });
    expect(source).toContain('    - [x] milk\n');
    expect(source).toContain('\n  - [ ] Tea\n');
  });
  it('keep tasks pasted into a plain list', () => {
    open('- Buy\n').commands.setTextSelection(at('Buy', true));
    const source = paste({ 'text/html': tasks, 'text/plain': 'milk' });
    expect(source).toContain('[x] milk');
    expect(source).toContain('Buy\n');
  });
  it.each([
    ['<pre>x = 1<div>y = 2</div></pre>', '```\nx = 1\ny = 2\n```\n'],
    ['<pre><div>a</div><div>b</div></pre>', '```\na\nb\n```\n'],
    ['<pre>a<div>b</div>c</pre>', '```\na\nb\nc\n```\n'],
    ['<ul><li role="checkbox" aria-checked="true">Buy <img src="milk.png" alt="milk"></li></ul>', '- [x] Buy ![milk](milk.png)\n'],
    ['<ul><li role="checkbox" aria-checked="true"> <img src="box.png"><p>Buy</p></li></ul>', '- [x] Buy\n'],
  ])('%s', (html, expected) => {
    open('');
    expect(paste({ 'text/html': html, 'text/plain': 'x' })).toBe(expected);
  });
});

describe('inserts', () => {
  it.each([
    ['LeftRight\n', 'Left', '[w]{.x}\n', 'Left [w]{.x} Right\n'],
    ['Left right\n', 'Left', '$`x`\n', 'Left $`x` right\n'],
    ['End.\n', 'End', 'a^[n]\n', 'End a^[n].\n'],
    ['End\n', 'End', '![a](b)\n', 'End\n\n![a](b)\n'],
  ])('%j behind %s: %j', (source, text, inserted, expected) => {
    open(source).commands.setTextSelection(at(text, true));
    expect(insertCarve(editor, inserted)).toBe(true);
    expect(editorToCarve(editor)).toBe(expected);
  });
  it.each(['{#pic width=150}\n![a](u)\n', '![a](u)\n%% why\n', '$$`x`\n'])('a phrase beside %j leaves it a block', image => {
    open(image);
    expect(insertCarve(editor, '[w]{.x}\n')).toBe(true);
    expect(editorToCarve(editor)).toContain(image);
  });
  it.each(['![a](u)\n%% why\n', '![a](u)\n', '$$`x`\n%% why\n', '![a](u)\n^ Caption\n', '$$`x`\n^ Caption\n'])('a phrase behind %j leaves it whole', image => {
    open(image);
    let end = 0;
    editor.state.doc.descendants((node, pos) => { if (['image', 'carveMath'].includes(node.type.name)) end = pos + node.nodeSize; });
    editor.commands.setTextSelection(end);
    expect(insertCarve(editor, '[w]{.x}\n')).toBe(true);
    expect(editorToCarve(editor)).toBe(`${image}\n[w]{.x}\n`);
  });
  it('a phrase between a space and an image comes first', () => {
    open('{#pic width=150}\n![a](u)\n');
    editor.view.dispatch(editor.state.tr.insertText(' ', 1));
    editor.commands.setTextSelection(2);
    insertCarve(editor, '[w]{.x}\n');
    expect(editorToCarve(editor)).toBe('[w]{.x}\n\n{#pic width=150}\n![a](u)\n');
  });
  it('a phrase goes between two images of one line', () => {
    open('![a](u)\n\n![b](v)\n');
    editor.view.dispatch(editor.state.tr.join(3));
    editor.commands.setTextSelection(2);
    insertCarve(editor, '[w]{.x}\n');
    expect(editorToCarve(editor)).toBe('![a](u) [w]{.x} ![b](v)\n');
  });
  it('a phrase goes into text that replaced an image', () => {
    open('![a](u)\n');
    editor.view.dispatch(editor.state.tr.replaceWith(1, 2, editor.schema.text('Hello world')));
    editor.commands.setTextSelection(at('Hello', true));
    insertCarve(editor, '[w]{.x}\n');
    expect(editorToCarve(editor)).toBe('Hello [w]{.x} world\n');
  });
  it('a cross-reference keeps the letters of its target', () => {
    expect(recipeById('crossref')!.source({ target: 'Café' })).toBe('</#Café>\n');
  });
});

it('a node selected in the previous document is not selected in another one', () => {
  open('***\n\nOld\n').commands.setNodeSelection(0);
  setCarveDocument(editor, carveToEditorDocument('***\n\nNew\n'));
  insertCarve(editor, '```js\nx\n```\n');
  expect(editorToCarve(editor)).toContain('***\n');
});
