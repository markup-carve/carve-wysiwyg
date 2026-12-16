/** Whole-document commands and undo, as the toolbar and the keyboard run them. */
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { SAMPLE } from '../src/sample';
import { carveToEditorDocument, createCarveEditor, editorToCarve, setCarveDocument } from '../src/editor';

let editor: Editor;
afterEach(() => editor.destroy());

function open(content: string): Editor {
  editor = createCarveEditor({ element: document.createElement('div'), content });
  return editor;
}

describe('commands over the whole document', () => {
  it('turns every block into a heading', () => {
    open('One *b*\n\nTwo\n').chain().selectAll().toggleHeading({ level: 1 }).run();
    expect(editorToCarve(editor)).toBe('= One *b*\n\n= Two\n');
  });

  it('quotes the content and leaves front matter and footnotes in the document', () => {
    open('---\ntitle: T\n---\n\nA[^1]\n\n[^1]: foo\n').chain().selectAll().toggleBlockquote().run();
    expect(editorToCarve(editor)).toBe('---\ntitle: T\n---\n\n> A[^1]\n\n[^1]: foo\n');
  });

  it.each(['toggleBlockquote', 'toggleBulletList', 'toggleHighlight', 'setParagraph'] as const)('saves the starter document after %s', command => {
    open(SAMPLE).commands.selectAll();
    editor.commands[command]();
    expect(() => editorToCarve(editor)).not.toThrow();
  });
});

describe('undo', () => {
  it('does not bring back the document loaded before', () => {
    open('First\n');
    editor.commands.insertContentAt(6, ' edited');
    setCarveDocument(editor, carveToEditorDocument('Second\n'));
    editor.commands.undo();
    expect(editorToCarve(editor)).toBe('Second\n');
  });
});
