import { expect, it } from 'vitest';
import { createCarveEditor, editorToCarve, insertCarve, setEditorFrontmatter } from '../src/editor';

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

it('collapses a dragged text range when inserting metadata', () => {
  const editor = createCarveEditor({ element: document.createElement('div'), content: 'Body\n' });
  try {
    editor.commands.setTextSelection({ from: 1, to: 5 });
    setEditorFrontmatter(editor, '---\ntitle: New\n---\n');
    expect(editor.state.selection.empty).toBe(true);
    editor.commands.insertContent('New ');
    expect(editorToCarve(editor)).toContain('New Body');
  } finally {
    editor.destroy();
  }
});

it('preserves a leading thematic break when inserting another recipe after metadata', () => {
  const editor = createCarveEditor({ element: document.createElement('div'), content: '***\n' });
  try {
    setEditorFrontmatter(editor, '---\ntitle: New\n---\n');
    expect(insertCarve(editor, 'Next\n')).toBe(true);
    expect(editorToCarve(editor)).toContain('***');
  } finally {
    editor.destroy();
  }
});

it('does not move into a nested panel when metadata is added before a container', () => {
  const editor = createCarveEditor({ element: document.createElement('div'), content: '::: div\nBody\n:::\n' });
  try {
    setEditorFrontmatter(editor, '---\ntitle: New\n---\n');
    expect(editor.state.selection.from).toBe(0);
    expect(insertCarve(editor, 'Next\n')).toBe(true);
    expect(editorToCarve(editor)).toContain('Body');
  } finally {
    editor.destroy();
  }
});
