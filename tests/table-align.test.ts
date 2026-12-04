import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { createCarveEditor } from '../src/editor';

let editor: Editor;
afterEach(() => editor.destroy());

function alignments(content: string): string[][] {
  const element = document.createElement('div');
  editor = createCarveEditor({ element, content });
  return [...element.querySelectorAll('tr')].map(row =>
    [...row.querySelectorAll<HTMLElement>('td, th')].map(cell => cell.style.textAlign));
}

describe('table alignment in the editor', () => {
  it('applies the column alignment to body cells', () => {
    expect(alignments('|= A |={>} B |\n| a | b |\n')).toEqual([['', 'right'], ['', 'right']]);
  });

  it('counts columns, not cells, after a span', () => {
    expect(alignments('|= A |= B |={>} C |\n| a | < | c |\n')).toEqual([['', '', 'right'], ['', 'right']]);
  });
});
