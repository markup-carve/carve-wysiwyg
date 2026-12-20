import { expect, it } from 'vitest';
import { createCarveEditor, editorToCarve, inspectedNode, insertCarve, withTreeAttributes } from '../src/editor';

it('reports rejected block insertion in a title', () => {
  const content = '::: tip "abc"\ntext\n:::\n';
  const editor = createCarveEditor({ element: document.createElement('div'), content });
  try {
    editor.commands.setTextSelection(3);
    expect(insertCarve(editor, '```js\nfoo()\n```\n')).toBe(false);
    expect(editorToCarve(editor)).toBe(content);
  } finally {
    editor.destroy();
  }
});

it('inspects the selected raw block inside a div', () => {
  const content = '{#outer}\n::: div\n{#inner .old}\n```=html\n<p>Hello</p>\n```\n:::\n';
  const editor = createCarveEditor({ element: document.createElement('div'), content });
  try {
    editor.commands.setNodeSelection(1);
    const node = inspectedNode(editor);
    expect(node.type.name).toBe('carveRawBlock');
    editor.commands.updateAttributes(node.type.name, { carve: withTreeAttributes(node.attrs.carve, 'new', 'test') });
    expect(editorToCarve(editor)).toBe(content.replace('#inner .old', '#new .test'));
  } finally {
    editor.destroy();
  }
});

it('reveals the frontmatter source on Enter', () => {
  const element = document.createElement('div');
  const editor = createCarveEditor({ element, content: '---\ntitle: Old\n---\n\nBody\n' });
  try {
    editor.commands.setNodeSelection(0);
    const summary = element.querySelector('.carve-frontmatter-summary');
    expect(summary?.getAttribute('aria-expanded')).toBe('false');
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(summary?.getAttribute('aria-expanded')).toBe('true');
  } finally {
    editor.destroy();
  }
});
