/**
 * The toolbar's tooltips name keyboard shortcuts; each one must be a binding
 * the editor actually registers, and every formatting button must name one.
 */
import { describe, it, expect, afterAll } from 'vitest';
import indexHtml from '../index.html?raw';
import readme from '../README.md?raw';
import { Editor } from '@tiptap/core';
import { EDITOR_EXTENSIONS, editorToCarve, setCarveDocument } from '../src/editor';
import { carveToEditorDocument, carveToHtmlRaw } from '../src/carve-import';

const editor = new Editor({
  element: document.createElement('div'),
  extensions: EDITOR_EXTENSIONS,
});
afterAll(() => editor.destroy());

/** Every key binding the loaded extensions register, lower-cased. */
function boundKeys(): Set<string> {
  const keys = new Set<string>();
  for (const ext of editor.extensionManager.extensions) {
    const add = (ext.config as { addKeyboardShortcuts?: () => Record<string, unknown> }).addKeyboardShortcuts;
    if (!add) continue;
    const ctx = {
      name: ext.name, options: ext.options, storage: ext.storage, editor,
      type: editor.schema.nodes[ext.name] ?? editor.schema.marks[ext.name],
    };
    for (const key of Object.keys(add.call(ctx))) keys.add(key.toLowerCase());
  }
  return keys;
}

/** `Ctrl/Cmd+Shift+H` -> `mod-shift-h`; `Shift+Enter` -> `shift-enter`. */
function binding(shortcut: string): string {
  return shortcut.replace('Ctrl/Cmd', 'Mod').split('+').join('-').toLowerCase();
}

const toolbar = new DOMParser()
  .parseFromString(indexHtml, 'text/html')
  .querySelector('.toolbar')!;
const SHORTCUT = /((?:Ctrl\/Cmd|Alt|Shift)\+.+?)(?=\)|, |$)/;

describe('toolbar tooltips', () => {
  const keys = boundKeys();
  const buttons = [...toolbar.querySelectorAll<HTMLButtonElement>('button[data-action], #open-code-block')];

  it.each(buttons.map(b => [b.getAttribute('aria-label'), b.title]))('%s names a bound shortcut', (_label, title) => {
    const shortcut = SHORTCUT.exec(title)?.[1];
    expect(shortcut, title).toBeTruthy();
    expect(keys.has(binding(shortcut!)), `${shortcut} is not bound`).toBe(true);
  });

  it('every shortcut named anywhere in the toolbar is bound', () => {
    for (const button of toolbar.querySelectorAll<HTMLButtonElement>('button[title]')) {
      const shortcut = SHORTCUT.exec(button.title)?.[1];
      // Alt+Shift+K is the app's own document-level handler, not an editor binding.
      if (shortcut && !shortcut.startsWith('Alt')) expect(keys.has(binding(shortcut)), shortcut).toBe(true);
    }
  });
});

describe('shortcuts of the README', () => {
  const shortcuts = readme.split('\n').filter(line => line.startsWith('| ') && line.includes('`'))
    .flatMap(line => [...line.matchAll(/`([^`]+)`/g)].map(match => match[1]));

  it('are bound', () => {
    const keys = boundKeys();
    expect(shortcuts).toContain('Mod+\\');
    // Alt+Shift+K is the app's own document-level handler, not an editor binding.
    expect(shortcuts.filter(name => !name.startsWith('Alt') && !keys.has(binding(name)))).toEqual([]);
  });

  it.each([
    ['Mod+Shift+X', { key: 'X', keyCode: 88, shiftKey: true }, 'a word b', 'a {~word~} b\n'],
    ['Mod+Shift+.', { key: '>', keyCode: 190, shiftKey: true }, 'a word b', '> a word b\n'],
    ['Mod+\\', { key: '\\', keyCode: 220 }, 'a */word/* b', 'a word b\n'],
  ])('%s does what it says', (_name, key, source, expected) => {
    setCarveDocument(editor, carveToEditorDocument(source));
    editor.commands.setTextSelection({ from: 3, to: 7 });
    const event = new KeyboardEvent('keydown', { ...key, ctrlKey: true, bubbles: true, cancelable: true });
    editor.view.dom.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(editorToCarve(editor)).toBe(expected);
  });
});

it('clear formatting keeps links, footnotes and tracked changes', () => {
  setCarveDocument(editor, carveToEditorDocument('*b* [l](u) x^[note] {+i+} [s]{.c}'));
  editor.commands.selectAll();
  editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', keyCode: 220, ctrlKey: true, bubbles: true, cancelable: true }));
  expect(editorToCarve(editor)).toBe('b [l](u) x^[note] {+i+} [s]{.c}\n');
});

describe('marks the new toolbar buttons toggle', () => {
  // 0.2 writes a highlight braced (U-067), a heading with `=` (C2-W-035) and a final line feed (C2-W-100).
  it.each([
    ['highlight', '{=word=}'],
    ['superscript', '{^word^}'],
    ['subscript', '{,word,}'],
    ['carveInsert', '{+word+}'],
    ['carveDelete', '{-word-}'],
  ])('%s serializes as %s', (mark, expected) => {
    setCarveDocument(editor, carveToEditorDocument('a word b'));
    editor.chain().setTextSelection({ from: 3, to: 7 }).toggleMark(mark).run();
    expect(editor.isActive(mark)).toBe(true);
    expect(editorToCarve(editor)).toBe(`a ${expected} b\n`);
  });

  it.each([3, 4, 5, 6])('heading level %i serializes', level => {
    setCarveDocument(editor, carveToEditorDocument('Title'));
    editor.chain().setTextSelection(2).toggleHeading({ level: level as 3 | 4 | 5 | 6 }).run();
    expect(editorToCarve(editor)).toBe(`${'='.repeat(level)} Title\n`);
  });

  it('writes an inserted thematic break as ***', () => {
    setCarveDocument(editor, carveToEditorDocument('Above'));
    editor.chain().setTextSelection(6).setHorizontalRule().run();
    expect(editorToCarve(editor)).toContain('\n***');
  });

  it('names the thematic break as it is written', () => {
    const title = toolbar.querySelector<HTMLButtonElement>('button[data-command="horizontalRule"]')!.title;
    expect(carveToHtmlRaw(`Above\n\n${/\((\S+) on its own line\)/.exec(title)![1]}\n`)).toContain('<hr>');
  });
});

describe('tooltip syntax', () => {
  // A bare `_u_`, `~s~` or `=m=` is text in 0.2 (U-065 to U-067); the tooltip names what the mark writes.
  it.each([
    ['underline', 'underline'],
    ['strike', 'strike'],
    ['highlight', 'highlight'],
    ['superscript', 'superscript'],
    ['subscript', 'subscript'],
    ['insert', 'carveInsert'],
    ['delete', 'carveDelete'],
  ])('%s names the spelling its mark writes', (action, mark) => {
    const title = toolbar.querySelector<HTMLButtonElement>(`button[data-action="${action}"]`)!.title;
    const syntax = /\((.+), (?:Ctrl|Alt|Shift)/.exec(title)![1];
    setCarveDocument(editor, carveToEditorDocument('a text b'));
    editor.chain().setTextSelection({ from: 3, to: 7 }).toggleMark(mark).run();
    expect(editorToCarve(editor), title).toBe(`a ${syntax} b\n`);
  });
});
