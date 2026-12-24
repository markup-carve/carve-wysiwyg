/** Whole-document commands and undo, as the toolbar and the keyboard run them. */
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { SAMPLE } from '../src/sample';
import { carveToEditorDocument, createCarveEditor, editorToCarve, selectionHidden, setCarveDocument } from '../src/editor';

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

describe('right after loading', () => {
  it('a heading command leaves the front matter alone', () => {
    open('---\ntitle: T\n---\n\nBody\n').commands.toggleHeading({ level: 1 });
    expect(editorToCarve(editor)).toBe('---\ntitle: T\n---\n\n= Body\n');
  });

  it('a heading command changes the first paragraph, not a footnote', () => {
    open('[^1]: note\n\nBody[^1]\n\nEnd\n').commands.toggleHeading({ level: 1 });
    expect(editorToCarve(editor)).toBe('[^1]: note\n\n= Body[^1]\n\nEnd\n');
  });

  it('typing goes into the body of a leading titled admonition, not its title', () => {
    const content = '::: note "Heads up"\nInside\n:::\n\nAfter\n';
    open(content).commands.insertContent('x');
    expect(editorToCarve(editor)).toBe(content.replace('Inside', 'xInside'));
  });

  it('typing goes into the body after a captioned image, not the caption', () => {
    const content = '![one](a.png)\n^ Caption\n\nBody\n';
    open(content).commands.insertContent('x');
    expect(editorToCarve(editor)).toBe(content.replace('Body', 'xBody'));
  });

  it.each([
    '![one](a.png)\n\nBody\n',
    '{.x}\n![one](a.png)\n\nBody\n',
    '$$`x^2`\n\nBody\n',
    '![one](a.png)\n\n$$`x^2`\n\nBody\n',
    '> ![one](a.png)\n\nBody\n',
    '- ![one](a.png)\n\nBody\n',
    '::: note\n![one](a.png)\n\nBody\n:::\n',
  ])('typing goes into the body after standalone media: %j', content => {
    open(content).commands.insertContent('x');
    expect(editorToCarve(editor)).toBe(content.replace('Body', 'xBody'));
  });

  it.each(['- > Body\n', '1. - Body\n', '- [ ] > Body\n', '- > ![one](a.png)\n\nBody\n'])('typing adds no text before the first block of a list item: %j', content => {
    open(content).commands.insertContent('x');
    expect(editorToCarve(editor)).toBe(content.replace('Body', 'xBody'));
  });

  it.each(['![one](a.png)\n', '$$`x^2`\n'])('typing keeps a media-only document loaded while everything was selected: %j', content => {
    open('Start\n').commands.selectAll();
    setCarveDocument(editor, carveToEditorDocument(content));
    editor.commands.insertContent('x');
    expect(editorToCarve(editor)).toBe(content.replace('\n', 'x\n'));
  });

  it('a text cursor does not become a node selection on a raw block at the end of the new document', () => {
    const element = document.createElement('div');
    const content = ':::: tabs\n::: tab "One"\nBody\n:::\n\n::: tab "Two"\n```=html\n<p>Hello</p>\n```\n:::\n::::\n';
    editor = createCarveEditor({ element, content: 'Start\n' });
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    setCarveDocument(editor, carveToEditorDocument(content));
    expect(element.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('One');
    editor.commands.insertContent('x');
    expect(editorToCarve(editor)).toBe(content.replace('Body', 'xBody'));
  });

  it('a node selected in the previous document does not carry over to another node of the new one', () => {
    const element = document.createElement('div');
    const content = ':::: tabs\n::: tab "One"\nBody\n:::\n\n::: tab "Two"\n```=html\n<p>Hello</p>\n```\n:::\n::::\n';
    editor = createCarveEditor({ element, content: 'Start\n\n{% note %}\n' });
    editor.commands.setNodeSelection(editor.state.doc.content.size - editor.state.doc.lastChild!.nodeSize);
    setCarveDocument(editor, carveToEditorDocument(content));
    editor.commands.toggleHeading({ level: 1 });
    expect(editorToCarve(editor)).toBe(content.replace('Body', '= Body'));
  });

  it('moves the cursor into the tab panel the reader switches to', () => {
    const element = document.createElement('div');
    const content = ':::: tabs\n::: tab "One"\n|= A |\n| a |\n:::\n\n::: tab "Two"\nBody\n:::\n::::\n';
    editor = createCarveEditor({ element, content });
    setCarveDocument(editor, carveToEditorDocument(content));
    expect(selectionHidden(editor)).toBe(false);
    element.querySelectorAll<HTMLElement>('[role="tab"]')[1].click();
    expect(selectionHidden(editor)).toBe(false);
    editor.commands.toggleHeading({ level: 1 });
    expect(editorToCarve(editor)).toBe(content.replace('Body', '= Body'));
  });

  it('shows the tab panel that holds the cursor', () => {
    const element = document.createElement('div');
    const content = ':::: tabs\n::: tab "One"\n```=html\n<p>Hello</p>\n```\n:::\n\n::: tab "Two"\nBody\n:::\n::::\n';
    editor = createCarveEditor({ element, content });
    setCarveDocument(editor, carveToEditorDocument(content));
    expect(element.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Two');
    editor.commands.toggleHeading({ level: 1 });
    expect(editorToCarve(editor)).toBe(content.replace('Body', '= Body'));
  });

  it('typing leaves the citation keys of a leading bibliography alone', () => {
    const references = '::: references\n:: doe\n: Doe, 2020.\n:::\n\n';
    open(`${references}Body :cite[doe]\n`).commands.insertContent('x');
    expect(editorToCarve(editor)).toBe(`${references}xBody :cite[doe]\n`);
  });

  it('announces the new cursor', () => {
    open('One\n');
    let active = false;
    editor.on('selectionUpdate', () => { active = editor.isActive('heading'); });
    setCarveDocument(editor, carveToEditorDocument('= Two\n'));
    expect(active).toBe(true);
  });

  it('typing keeps a document loaded while everything was selected', () => {
    open('First\n').commands.selectAll();
    setCarveDocument(editor, carveToEditorDocument('Second\n'));
    editor.commands.insertContent('x');
    expect(editorToCarve(editor)).toBe('xSecond\n');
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
