import { closeHistory } from '@tiptap/pm/history';
import { expect, it } from 'vitest';
import { carveToEditorDocument, setCarveDocument, applyInspectedAttributes, createCarveEditor, editorToCarve, inspectedNode, inspectorTreeFields, insertCarve, onInspectorUpdate, withTreeAttributes } from '../src/editor';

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
    applyInspectedAttributes(editor, { tree: { id: 'new', classes: 'test' } });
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

it('changes only the selected div when the same node type is nested', () => {
  const content = '{#outer}\n:::: div\n{#inner}\n::: div\nBody\n:::\n::::\n';
  const editor = createCarveEditor({ element: document.createElement('div'), content });
  try {
    editor.commands.setNodeSelection(0);
    const outer = inspectedNode(editor);
    expect(outer.firstChild?.type.name).toBe('carveDiv');
    applyInspectedAttributes(editor, { tree: { id: 'changed', classes: '' } });
    expect(editor.state.doc.firstChild?.attrs.carve.attrs.id).toBe('changed');
    expect(editor.state.doc.firstChild?.firstChild?.attrs.carve.attrs.id).toBe('inner');
  } finally {
    editor.destroy();
  }
});

it('expands only the selected metadata card', () => {
  const element = document.createElement('div');
  const content = '---\ntitle: First\n---\n\nBody\n\n---yaml\ntitle: Second\n---\n';
  const editor = createCarveEditor({ element, content });
  try {
    const doc = editor.state.doc;
    editor.commands.setNodeSelection(doc.child(0).nodeSize + doc.child(1).nodeSize);
    expect(inspectedNode(editor).type.name).toBe('carveFrontmatter');
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const cards = element.querySelectorAll('.carve-frontmatter-summary');
    expect(Array.from(cards, card => card.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
  } finally {
    editor.destroy();
  }
});

it('keeps the edited node selected for a second attribute change', () => {
  const content = '{#outer}\n:::: div\n{#inner}\n::: div\nBody\n:::\n::::\n';
  const editor = createCarveEditor({ element: document.createElement('div'), content });
  try {
    editor.commands.setNodeSelection(0);
    for (const id of ['first', 'second']) {
      applyInspectedAttributes(editor, { tree: { id, classes: '' } });
      expect(inspectedNode(editor)).toBe(editor.state.doc.firstChild);
      expect(inspectorTreeFields(inspectedNode(editor)).id).toBe(id);
    }
  } finally {
    editor.destroy();
  }
});

it('reads the restored class after undo before changing the selected raw block ID', () => {
  const content = '{#old .red}\n```=html\n<p>Hello</p>\n```\n';
  const editor = createCarveEditor({ element: document.createElement('div'), content });
  try {
    editor.commands.setNodeSelection(0);
    editor.view.dispatch(closeHistory(editor.state.tr));
    let displayed = inspectedNode(editor);
    onInspectorUpdate(editor, () => { displayed = inspectedNode(editor); }, () => {});
    applyInspectedAttributes(editor, { tree: { id: 'old', classes: 'changed' } });
    expect(editor.commands.undo()).toBe(true);
    const restored = displayed;
    expect(inspectorTreeFields(restored).classes).toBe('red');
    applyInspectedAttributes(editor, {
      tree: { id: 'new', classes: inspectorTreeFields(restored).classes },
    });
    expect(editorToCarve(editor)).toBe(content.replace('#old', '#new'));
  } finally {
    editor.destroy();
  }
});

it('refreshes the selected block on a silent document load', () => {
  const content = '{#old .red}\n```=html\n<p>Hello</p>\n```\n';
  const editor = createCarveEditor({ element: document.createElement('div'), content });
  try {
    editor.commands.setNodeSelection(0);
    let displayed = inspectedNode(editor);
    onInspectorUpdate(editor, () => { displayed = inspectedNode(editor); }, () => {});
    setCarveDocument(editor, carveToEditorDocument(content.replace('.red', '.blue')));
    expect(inspectorTreeFields(displayed).classes).toBe('blue');
  } finally {
    editor.destroy();
  }
});

it('reveals metadata for a synthetic Enter command', () => {
  const element = document.createElement('div');
  const editor = createCarveEditor({ element, content: '---\ntitle: Old\n---\n\nBody\n' });
  try {
    editor.commands.setNodeSelection(0);
    editor.commands.keyboardShortcut('Enter');
    expect(element.querySelector('.carve-frontmatter-summary')?.getAttribute('aria-expanded')).toBe('true');
  } finally {
    editor.destroy();
  }
});

it('edits only the inspected paragraph and refreshes its class on undo', () => {
  const content = '{#one .red}\nFirst\n\n{#two .blue}\nSecond\n';
  const editor = createCarveEditor({ element: document.createElement('div'), content });
  try {
    editor.commands.setTextSelection({ from: 2, to: editor.state.doc.content.size - 2 });
    editor.view.dispatch(closeHistory(editor.state.tr));
    let displayed = inspectedNode(editor);
    onInspectorUpdate(editor, () => { displayed = inspectedNode(editor); }, () => {});
    applyInspectedAttributes(editor, { tree: { id: 'new', classes: 'changed' } });
    expect(editorToCarve(editor)).toBe(content.replace('#one .red', '#new .changed'));
    expect(inspectorTreeFields(displayed).classes).toBe('changed');
    expect(editor.commands.undo()).toBe(true);
    expect(inspectorTreeFields(displayed).classes).toBe('red');
  } finally {
    editor.destroy();
  }
});

it('rejects invalid scalar edits and keeps metadata separate', () => {
  const editor = createCarveEditor({ element: document.createElement('div'), content: '= Heading\n' });
  try {
    editor.commands.setTextSelection(2);
    const original = inspectedNode(editor).attrs;
    // @ts-expect-error Invalid payloads must be rejected both by TypeScript and at runtime.
    applyInspectedAttributes(editor, { fields: { carve: 'invalid', level: 'false', missing: true } });
    expect(inspectedNode(editor).attrs).toEqual(original);
  } finally {
    editor.destroy();
  }
});

it('does not replace a heading or add history when its level is cleared', () => {
  const editor = createCarveEditor({ element: document.createElement('div'), content: '= Heading\n' });
  try {
    editor.commands.setTextSelection(2);
    const before = editor.state;
    // @ts-expect-error Invalid payloads must be rejected both by TypeScript and at runtime.
    applyInspectedAttributes(editor, { fields: { level: null } });
    expect(editor.state).toBe(before);
  } finally {
    editor.destroy();
  }
});

it('preserves key-value pairs and sibling metadata when editing tree attributes', () => {
  const keyValues: [string, string][] = [['lang', 'fr']];
  const result = withTreeAttributes({ attrs: { keyValues }, task: { mark: 'x' } }, 'new', 'red');
  expect(result?.attrs?.keyValues).toEqual(keyValues);
  expect(result?.task.mark).toBe('x');
});

it.each(['', '^ Caption\n'])('edits the image owner and keeps the selected image with caption %s', caption => {
  const content = '{#figure .red}\n![alt](u)\n' + caption;
  const editor = createCarveEditor({ element: document.createElement('div'), content });
  try {
    editor.commands.setNodeSelection(caption ? 2 : 1);
    const owner = inspectedNode(editor);
    expect(inspectorTreeFields(owner).id).toBe('figure');
    applyInspectedAttributes(editor, { tree: { id: 'changed', classes: 'red' } });
    expect(editor.state.selection.from).toBe(caption ? 2 : 1);
    expect(editorToCarve(editor)).toBe(content.replace('#figure', '#changed'));
  } finally {
    editor.destroy();
  }
});

it('edits the block ID of selected display math', () => {
  const content = '{#eq}\n$$`a`\n';
  const editor = createCarveEditor({ element: document.createElement('div'), content });
  try {
    editor.commands.setNodeSelection(1);
    applyInspectedAttributes(editor, { tree: { id: 'changed', classes: '' } });
    expect(editorToCarve(editor)).toBe(content.replace('#eq', '#changed'));
  } finally {
    editor.destroy();
  }
});

it('targets the admonition for math selected in its title', () => {
  const content = '{#old}\n::: tip "$`x`"\nBody\n:::\n';
  const editor = createCarveEditor({ element: document.createElement('div'), content });
  try {
    editor.commands.setNodeSelection(2);
    const owner = inspectedNode(editor);
    expect(owner.type.name).toBe('carveAdmonition');
    applyInspectedAttributes(editor, { tree: { id: 'changed', classes: '' } });
    expect(editorToCarve(editor)).toContain('#changed');
  } finally {
    editor.destroy();
  }
});

it('resets pending edits when new content has identical stored attributes', () => {
  const content = '{#old .red}\n```=html\n<p>Hello</p>\n```\n';
  const editor = createCarveEditor({ element: document.createElement('div'), content });
  try {
    editor.commands.setNodeSelection(0);
    let id = 'pending';
    onInspectorUpdate(editor, () => { id = inspectorTreeFields(inspectedNode(editor)).id; }, () => {});
    setCarveDocument(editor, carveToEditorDocument(content.replace('Hello', 'World')));
    expect(id).toBe('old');
  } finally {
    editor.destroy();
  }
});

it('reveals the next panel when leaving a raw field with the arrow key', () => {
  const element = document.createElement('div');
  const content = ':::: tabs\n::: tab "One"\n```=html\n<p>Hello</p>\n```\n:::\n\n::: tab "Two"\nBody\n:::\n::::\n';
  const editor = createCarveEditor({ element, content });
  try {
    const source = element.querySelector<HTMLTextAreaElement>('textarea.carve-source')!;
    source.setSelectionRange(source.value.length, source.value.length);
    source.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(element.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Two');
  } finally {
    editor.destroy();
  }
});
