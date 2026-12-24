/** Typing beside a marker or an inline extension must not change what the author did not touch. */
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { createCarveEditor, editorToCarve } from '../src/editor';

let editor: Editor;
afterEach(() => editor.destroy());

/** Load `source`, put the cursor directly before or after `text` and type there as the keyboard does. */
function type(source: string, side: 'before' | 'after', text: string, typed: string): string {
  editor = createCarveEditor({ element: document.createElement('div'), content: source });
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    const index = node.isText ? node.text!.indexOf(text) : -1;
    if (at < 0 && index >= 0) at = pos + index + (side === 'after' ? text.length : 0);
  });
  expect(at).toBeGreaterThan(0);
  editor.commands.setTextSelection(at);
  const { view } = editor;
  if (!view.someProp('handleTextInput', handle => handle(view, at, at, typed, () => view.state.tr.insertText(typed, at, at)))) {
    view.dispatch(view.state.tr.insertText(typed, at, at));
  }
  return editorToCarve(editor);
}

describe('an edit in a nested ordered list', () => {
  it.each([
    ['- 1. Body\n', '- 1. Body!\n'],
    ['- 3) Body\n', '- 3) Body!\n'],
    ['- . Body\n', '- . Body!\n'],
  ])('keeps the marker of %j', (source, saved) => {
    expect(type(source, 'after', 'Body', '!')).toBe(saved);
  });
});

describe('typing at the start of a citation', () => {
  it.each([':cite[a]\n', 'see :cite[a] ok\n'])('never changes the key of %j', source => {
    expect(type(source, 'before', 'a', 'x')).toContain(':cite[a]');
  });
});
