import { expect, it } from 'vitest';
import { createCarveEditor, editorToCarve, setEditorFrontmatter } from '../src/editor';

it('replaces selected frontmatter without duplicating metadata or changing the body', () => {
  const editor = createCarveEditor({
    element: document.createElement('div'),
    content: '---\ntitle: Old\n---\n\nBody\n',
  });
  try {
    editor.commands.setNodeSelection(0);
    setEditorFrontmatter(editor, '---\ntitle: New\n---\n');
    expect(editorToCarve(editor)).toBe('---\ntitle: New\n---\n\nBody\n');
  } finally {
    editor.destroy();
  }
});

it('collapses a whole-document selection after adding metadata', () => {
  const editor = createCarveEditor({ element: document.createElement('div'), content: 'Body\n' });
  try {
    editor.commands.selectAll();
    setEditorFrontmatter(editor, '---\ntitle: New\n---\n');
    expect(editor.state.selection.empty).toBe(true);
    expect(editorToCarve(editor)).toContain('Body');
  } finally {
    editor.destroy();
  }
});
