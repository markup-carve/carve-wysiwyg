/**
 * Tiptap editor wiring for the Carve WYSIWYG app.
 *
 * The editor runs on the Carve 0.2 Tiptap kit (carve-grammars `./tiptap`): it is
 * loaded from the engine's tree and every change is written back through the
 * engine's writer, so divs, titles, attributes, fence info and task states keep
 * their structure after an edit.
 */
import { editListTable, fillEmptyCells, ListTableView, openEmptyCells, type TableEdit } from './list-table';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { isHistoryTransaction } from '@tiptap/pm/history';
import type { EditorView } from '@tiptap/pm/view';
import { EditorState, NodeSelection, Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Editor, Extension } from '@tiptap/core';
import type { Extensions, JSONContent } from '@tiptap/core';
import * as carve from '@markup-carve/carve';
import { importDocument } from '@markup-carve/carve';
import { CarveKit, carveToProseMirror, proseMirrorToTree, serializeToCarve } from '@markup-carve/carve-grammars/tiptap';
import { CarveCodeHighlight } from './code-highlight';
import { PasteImport, type PasteLoss } from './paste';

export interface CarveEditorOptions {
  element: HTMLElement;
  content?: string;
  onUpdate?: (carve: string, losses: SaveLoss[]) => void;
  /** What a paste from another program left out, before its transaction. Empty for any other paste. */
  onPaste?: (losses: PasteLoss[]) => void;
}

/** A Carve document prepared for the editor: its source and the kit's ProseMirror document. */
export interface EditorDocument {
  source: string;
  content: JSONContent;
}

/** The marks that only change how text looks. A link, a footnote or a tracked change is content. */
const LOOKS = ['bold', 'italic', 'strike', 'code', 'underline', 'highlight', 'subscript', 'superscript', 'carveSmallCaps'];

/** The shortcuts the toolbar (index.html) and the README name beyond Tiptap's defaults. */
const CarveShortcuts = Extension.create({
  name: 'carveShortcuts',
  addKeyboardShortcuts() {
    const heading = (level: 1 | 2 | 3 | 4 | 5 | 6) => () => this.editor.commands.toggleHeading({ level });
    return {
      'Mod-1': heading(1), 'Mod-2': heading(2), 'Mod-3': heading(3),
      'Mod-4': heading(4), 'Mod-5': heading(5), 'Mod-6': heading(6),
      'Mod-Shift-x': () => this.editor.commands.toggleStrike(),
      'Mod-Shift-.': () => this.editor.commands.toggleBlockquote(),
      'Mod-\\': () => this.editor.commands.command(({ commands }) => {
        LOOKS.forEach(mark => commands.unsetMark(mark));
        return true;
      }),
      'Mod-Shift-e': () => this.editor.commands.toggleCodeBlock(),
      'Mod-Shift-i': () => this.editor.commands.toggleMark('carveInsert'),
      'Mod-Shift-d': () => this.editor.commands.toggleMark('carveDelete'),
      'Mod-Shift-k': () => {
        if (this.editor.isActive('link')) return this.editor.commands.unsetLink();
        const href = typeof window === 'undefined' ? null : window.prompt('Link URL:');
        return href ? this.editor.commands.setLink({ href }) : false;
      },
    };
  },
});

export const EDITOR_EXTENSIONS: Extensions = [ListTableView, 
  CarveKit,
  CarveShortcuts,
  CarveCodeHighlight,
];

/** Something the editor shows that Carve source cannot hold, as the engine reports it. */
export type SaveLoss = Pick<carve.Diagnostic, 'code' | 'message' | 'path'>;

/** Carve source for a kit document. A tree the writer cannot spell is written in the nearest form, and `losses` takes its report. */
function writeDocument(document: JSONContent, source?: string, losses: SaveLoss[] = []): string {
  const json = fillEmptyCells(document);
  try {
    if (source !== undefined) {
      const edited = preserveSingleTextEdit(json, source);
      if (edited !== null) return edited;
    }
    return serializeToCarve(json, { engine: carve, source });
  } catch (error) {
    if (!(error instanceof carve.CarveWriteError)) throw error;
    const written = carve.writeWithDiagnostics(proseMirrorToTree(json) as never);
    losses.push(...written.diagnostics);
    return written.source;
  }
}

/** Keep authored block markers when one text leaf changes and the result parses to the edited tree. */
function preserveSingleTextEdit(json: JSONContent, source: string): string | null {
  interface TextTreeNode {
    type: string;
    value?: string;
    pos?: { startOffset: number; endOffset: number };
    children?: readonly TextTreeNode[];
  }
  const before: TextTreeNode = carve.parse(source, { positions: true });
  const after: TextTreeNode = proseMirrorToTree(json);
  const edits: Array<{ start: number; end: number; value: string }> = [];
  let editedInQuote = false;
  const visit = (oldNode: TextTreeNode, newNode: TextTreeNode, inQuote = false): boolean => {
    if (oldNode.type !== newNode.type) return false;
    if (oldNode.type === 'text' && oldNode.value !== newNode.value) {
      if (oldNode.pos?.startOffset === undefined || oldNode.pos?.endOffset === undefined) return false;
      if (newNode.value === undefined) return false;
      editedInQuote = inQuote;
      edits.push({ start: oldNode.pos.startOffset, end: oldNode.pos.endOffset, value: newNode.value });
      return true;
    }
    const oldChildren = oldNode.children ?? [];
    const newChildren = newNode.children ?? [];
    if (oldChildren.length !== newChildren.length) return false;
    return oldChildren.every((child, index) => visit(child, newChildren[index], inQuote || oldNode.type === 'block_quote'));
  };
  if (!source.includes('::: >') || !visit(before, after) || edits.length !== 1 || !editedInQuote) return null;
  const edit = edits[0];
  const start = carve.stringOffsetOfByte(source, edit.start);
  const end = carve.stringOffsetOfByte(source, edit.end);
  const candidate = source.slice(0, start) + edit.value + source.slice(end);
  return carve.treesEqual(carve.parse(candidate), after as never) ? candidate : null;
}

/** Carve source prepared for the editor. */
export function carveToEditorDocument(source: string): EditorDocument {
  return { source, content: openEmptyCells(carveToProseMirror(source, { engine: carve })) };
}

/** Canonical markup the editor writes for `source`: the engine's writer over the kit's tree. */
export function canonicalCarve(source: string): string {
  return writeDocument(carveToEditorDocument(source).content);
}

/** Carve source for HTML pasted or dropped from elsewhere, through the engine's HTML importer with raw HTML off. */
export function htmlToCarve(html: string): string {
  return importDocument(html, { from: 'html', rawHtml: false, listTable: true }).source;
}

/** The source each editor was loaded from: an unedited document writes it back byte for byte. */
const loaded = new WeakMap<Editor, string>();

function revealSourcePanels(view: EditorView): boolean {
  const tabs = hiddenPanelTabs(view);
  tabs.forEach(tab => tab.click());
  return tabs.length > 0;
}

/** Add or delete a row or a column at the cursor, in a pipe table or a list table. */
export function editTable(editor: Editor, edit: TableEdit): boolean {
  if (selectionHidden(editor)) return false;
  const tr = editListTable(editor.state, edit);
  if (tr !== null) {
    editor.view.dispatch(tr);
    editor.view.focus();
    return true;
  }
  const chain = editor.chain().focus();
  return { addRow: () => chain.addRowAfter(), deleteRow: () => chain.deleteRow(), addColumn: () => chain.addColumnAfter(), deleteColumn: () => chain.deleteColumn() }[edit]().run();
}

/** Whether the selection sits in a tab panel that is not shown, for example after the reader clicked another tab. */
export function selectionHidden(editor: Editor): boolean {
  return hiddenPanelTabs(editor.view).length > 0;
}

/** The tabs to select so that every panel around the selection is shown. */
function hiddenPanelTabs(view: EditorView): HTMLElement[] {
  const hidden: HTMLElement[] = [];
  const selection = view.state.selection;
  let child = selection instanceof NodeSelection
    ? view.nodeDOM(selection.from)
    : view.domAtPos(selection.head).node;
  while (child && child !== view.dom) {
    const parent = child.parentElement;
    const container = parent?.parentElement;
    if (parent && container?.hasAttribute('data-active-child') && container.lastElementChild === parent) {
      const tabs = container.querySelectorAll<HTMLElement>(':scope > [role="tablist"] [role="tab"]');
      const offset = Number(container.dataset.activeChild) - Number(container.dataset.active);
      const index = Array.from(parent.children).findIndex(element => element === child) - offset;
      if (tabs[index]?.getAttribute('aria-selected') === 'false') hidden.push(tabs[index]);
    }
    child = parent;
  }
  return hidden;
}

function revealSelectedMetadata(view: EditorView): void {
  const selection = view.state.selection;
  if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'carveFrontmatter') return;
  const card = view.nodeDOM(selection.from);
  if (card instanceof HTMLElement) {
    card.querySelector<HTMLButtonElement>('.carve-frontmatter-summary[aria-expanded="false"]')?.click();
  }
}

export function createCarveEditor(opts: CarveEditorOptions): Editor {
  const sourceHistory = new WeakSet<Transaction>();
  const editor: Editor = new Editor({
    element: opts.element,
    extensions: [...EDITOR_EXTENSIONS, PasteImport.configure({
      onPaste: losses => opts.onPaste?.(losses),
      html: doc => carve.render(writeDocument(doc.toJSON())),
    })],
    editorProps: {
      handleKeyDown(view, event) {
        if (event.key === 'Enter') revealSelectedMetadata(view);
        return false;
      },
    },
    onTransaction: ({ editor, transaction }) => {
      if (transaction.selectionSet && transaction.scrolledIntoView || isHistoryTransaction(transaction)) {
        if (revealSourcePanels(editor.view)) {
          queueMicrotask(() => {
            if (!editor.isDestroyed) editor.commands.scrollIntoView();
          });
        }
      }
      if (sourceHistory.has(transaction)) revealSelectedMetadata(editor.view);
    },
    onUpdate: ({ editor }) => {
      const losses: SaveLoss[] = [];
      opts.onUpdate?.(editorToCarve(editor, losses), losses);
    },
  });
  editor.on('beforeTransaction', ({ transaction }) => {
    if (!isHistoryTransaction(transaction)) return;
    const active = editor.view.root.activeElement;
    if (active?.matches('textarea.carve-source') && editor.view.dom.contains(active)) sourceHistory.add(transaction);
  });
  if (opts.content) setCarveDocument(editor, carveToEditorDocument(opts.content));
  return editor;
}

const OUTSIDE_BODY = new Set(['carveFrontmatter', 'carveComment', 'carveRawBlock', 'carveFootnote', 'carveCaption']);
// Titles, captions and terms are textblocks too, but typing there right after loading edits structure.
const BODY_TEXT = new Set(['paragraph', 'heading']);
// The kit's paragraph around a standalone image or display formula: text in it makes the media inline.
const MEDIA_ROLES = new Set(['image', 'math']);
const ITEMS = new Set(['listItem', 'taskItem']);

/** The empty paragraph the kit puts first in a list item whose source starts with another block. */
function isItemPlaceholder(node: ProseMirrorNode, parent: ProseMirrorNode | null, index: number): boolean {
  return node.content.size === 0 && index === 0 && parent !== null && parent.childCount > 1 && ITEMS.has(parent.type.name);
}

function isBodyText(node: ProseMirrorNode, parent: ProseMirrorNode | null, index: number): boolean {
  return BODY_TEXT.has(node.type.name) && !MEDIA_ROLES.has(node.attrs.carve?.role) && !isItemPlaceholder(node, parent, index);
}

/** A cursor in the first body text, so a command right after loading does not change the front matter. */
function bodyStart(doc: ProseMirrorNode): Selection | null {
  let at: number | null = null;
  doc.descendants((node, pos, parent, index) => {
    if (at !== null || OUTSIDE_BODY.has(node.type.name) || node.attrs.carve?.kind === 'references') return false;
    if (!node.isTextblock) return true;
    if (isBodyText(node, parent, index)) at = pos + 1;
    return false;
  });
  return at === null ? null : TextSelection.create(doc, at);
}

/** Load a prepared document into the editor, with an undo history of its own. */
export function setCarveDocument(editor: Editor, doc: EditorDocument): void {
  const { selection: before, doc: previous } = editor.state;
  const selectedNode = before instanceof NodeSelection ? { from: before.from, type: before.node.type } : null;
  editor.commands.setCarveContent(doc.content, { emitUpdate: false });
  // Undo would otherwise bring back the previous document, which `loaded` no longer describes.
  // A selected node stays selected, for the inspector, when nothing but its block changed. Otherwise this is another document.
  const { doc: current, plugins, selection } = editor.state;
  const block = before.$from.index(0);
  const same = previous.childCount === current.childCount && previous.children.every((child, index) => index === block || child.eq(current.child(index)));
  const reload = selectedNode !== null && same && selection instanceof NodeSelection
    && selection.from === selectedNode.from && selection.node.type === selectedNode.type;
  const start = reload ? selection : bodyStart(current) ?? Selection.atEnd(current);
  editor.view.updateState(EditorState.create({ doc: current, selection: start, plugins }));
  loaded.set(editor, doc.source);
  revealSourcePanels(editor.view);
  // updateState runs no transaction, so listeners such as the toolbar do not hear of the new cursor.
  editor.emit('selectionUpdate', { editor, transaction: editor.state.tr });
}

/** The front matter of the editor document as Carve source, or '' when it has none. */
export function editorFrontmatter(editor: Editor): string {
  const first = editor.getJSON().content?.[0];
  if (first?.type !== 'carveFrontmatter') return '';
  return writeDocument({ type: 'doc', content: [first] });
}

/** Replace the front matter at the head of the document with the front matter of `source`, or add it. */
export function setEditorFrontmatter(editor: Editor, source: string): void {
  const node = carveToEditorDocument(source).content.content?.find(child => child.type === 'carveFrontmatter');
  const doc = editor.state.doc;
  const first = doc.firstChild;
  const to = first?.type.name === 'carveFrontmatter' ? first.nodeSize : 0;
  if (node) {
    // The kit redirects insertContentAt around selected source nodes. Metadata always targets the head.
    const metadata = editor.schema.nodeFromJSON(node);
    const tr = editor.state.tr.replaceWith(0, to, metadata);
    // Descending into a container can put the caret in a hidden panel.
    const caret = tr.doc.maybeChild(1)?.isTextblock ? TextSelection.create(tr.doc, metadata.nodeSize + 1) : null;
    tr.setSelection(caret ?? NodeSelection.create(tr.doc, 0));
    editor.view.dispatch(tr);
  } else if (to > 0) editor.chain().deleteRange({ from: 0, to }).run();
}

const isMedia = (node: ProseMirrorNode): boolean => ['image', 'carveMath'].includes(node.type.name);

/** Whether a paragraph is an image or formula of its own. Its role stays when text replaces them; comments and spaces can follow them. */
function isMediaBlock(node: ProseMirrorNode): boolean {
  if (!MEDIA_ROLES.has(node.attrs.carve?.role)) return false;
  const rest = node.children.filter(child => !isMedia(child));
  return rest.length === node.childCount - 1
    && rest.every(child => child.isText ? !child.text?.trim() : child.type.name === 'carveSoftBreak' || child.attrs.carve?.type === 'comment');
}

/** Insert the blocks of Carve `source` at the selection. */
export function insertCarve(editor: Editor, source: string): boolean {
  const content = carveToEditorDocument(source).content.content ?? [];
  const before = editor.state.doc;
  const { $from, $to } = editor.state.selection;
  const [only] = content;
  // A phrase goes into the line at the cursor, as a word of its own. An image or formula alone is a block.
  if (content.length === 1 && only.type === 'paragraph' && !only.attrs?.carve?.role && !only.attrs?.carve?.attrs
    && $from.sameParent($to) && $from.parent.type.name === 'paragraph' && $from.parent.content.size
    && !isMediaBlock($from.parent)) {
    const words = [...only.content ?? []];
    const [left, right] = [$from.nodeBefore, $to.nodeAfter];
    if (left && !/[\s(\[]$/.test(left.text ?? '')) words.unshift({ type: 'text', text: ' ' });
    if (right && (!right.isText || /^[\p{L}\p{N}]/u.test(right.text ?? ''))) words.push({ type: 'text', text: ' ' });
    editor.chain().focus().insertContent(words).run();
    return editor.state.doc !== before;
  }
  // Before or behind the whole image: split, it would lose its id or its comment lines. The kit places what goes beside one with a caption.
  if ($from.pos === $to.pos && $from.parent.type.name === 'paragraph' && isMediaBlock($from.parent)) {
    const behind = $from.parent.children.slice(0, $from.index()).some(isMedia);
    editor.chain().focus().insertContentAt(behind ? $from.after() : $from.before(), content).run();
  } else editor.chain().focus().insertContent(content).run();
  return editor.state.doc !== before;
}

// Undo can change attributes without moving the selection.
export function onInspectorUpdate(editor: Editor, refresh: () => void, syncTask: () => void): void {
  let previous = inspectedNode(editor);
  editor.on('selectionUpdate', () => {
    previous = inspectedNode(editor);
    refresh();
  });
  editor.on('transaction', ({ transaction }) => {
    if (!transaction.docChanged) return;
    const current = inspectedNode(editor);
    if (transaction.getMeta('carveSetContent') || !sameInspectorFields(previous, current)) refresh();
    else syncTask();
    previous = current;
  });
}

export function inspectorTreeFields(node: ProseMirrorNode): { id: string; classes: string } {
  const metadata: TreeMetadata | null = node.attrs.carve;
  const { id, classes } = metadata?.attrs ?? {};
  return {
    id: typeof id === 'string' ? id : '',
    classes: Array.isArray(classes) && classes.every(item => typeof item === 'string') ? classes.join(' ') : '',
  };
}

function sameInspectorFields(previous: ProseMirrorNode, current: ProseMirrorNode): boolean {
  if (previous.type !== current.type) return false;
  const before = inspectorTreeFields(previous);
  const after = inspectorTreeFields(current);
  return before.id === after.id && before.classes === after.classes
    && Object.keys(current.attrs).every(name => !isInspectorField(name) || previous.attrs[name] === current.attrs[name]);
}

interface TreeMetadata {
  attrs?: carve.Attrs;
}

type AdmonitionKind = carve.AdmonitionNode['kind'];
const admonitionKinds: readonly AdmonitionKind[] = ['note', 'tip', 'warning', 'danger', 'info', 'success', 'example', 'quote'];

function isAdmonitionKind(value: string): value is AdmonitionKind {
  return admonitionKinds.some(kind => kind === value);
}

const numericFields = ['level', 'start', 'colspan', 'rowspan'] as const;
type Alignment = 'left' | 'center' | 'right';
function isAlignment(value: string): value is Alignment {
  return value === 'left' || value === 'center' || value === 'right';
}
type NumericField = typeof numericFields[number];
type InspectorFields = Partial<Record<NumericField, number> & { language: string | null; kind: AdmonitionKind; align: Alignment | null; textAlign: Alignment | null }>;

export function isInspectorField(name: string): name is keyof InspectorFields {
  return name === 'kind' || name === 'align' || name === 'textAlign' || numericFields.some(key => key === name) || name === 'language';
}

export function readInspectorFields(form: HTMLElement): InspectorFields {
  const fields: InspectorFields = {};
  for (const { name, value } of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) {
    if (!isInspectorField(name)) continue;
    if (name === 'kind') {
      if (isAdmonitionKind(value)) fields.kind = value;
    } else if (name === 'align' || name === 'textAlign') {
      if (value === '') fields[name] = null;
      else if (isAlignment(value)) fields[name] = value;
    } else if (name === 'language') {
      fields[name] = value || null;
    } else if (value.trim()) {
      fields[name] = Number(value);
    }
  }
  return fields;
}

export interface InspectorAttributes {
  tree?: { id: string; classes: string };
  fields?: InspectorFields;
}

function validField(name: keyof InspectorFields, value: string | number | null): boolean {
  if (numericFields.some(key => key === name)) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) return false;
    if (name === 'start') return value >= 0 && value <= 999_999_999;
    return (value >= 1 && (name !== 'level' || value <= 6));
  }
  if (name === 'kind') return typeof value === 'string' && isAdmonitionKind(value);
  if (value === null) return true;
  if (typeof value !== 'string') return false;
  return name === 'align' || name === 'textAlign' ? isAlignment(value) : true;
}

export function applyInspectedAttributes(editor: Editor, attrs: InspectorAttributes): void {
  const { selection, tr } = editor.state;
  const { node, pos } = inspectorTarget(editor);
  if (pos < 0) return;
  const fields: InspectorFields = { ...attrs.fields };
  for (const [name, value] of Object.entries(fields)) {
    if (!isInspectorField(name)) return;
    if (!Object.hasOwn(node.attrs, name) || !validField(name, value)) delete fields[name];
  }
  const metadata: TreeMetadata | null = node.attrs.carve;
  const tree = attrs.tree ? { carve: withTreeAttributes(metadata, attrs.tree.id, attrs.tree.classes) } : {};
  const next = { ...node.attrs, ...fields, ...tree };
  if (node.hasMarkup(node.type, next, node.marks)) {
    editor.view.focus();
    return;
  }
  tr.setNodeMarkup(pos, undefined, next);
  if (selection instanceof NodeSelection) tr.setSelection(NodeSelection.create(tr.doc, selection.from));
  editor.view.dispatch(tr);
  editor.view.focus();
}

function inspectorTarget(editor: Editor) {
  const selection = editor.state.selection;
  const { $from } = selection;
  if (selection instanceof NodeSelection && !selection.node.isInline) {
    return { node: selection.node, pos: selection.from };
  }
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === 'carveTitle') continue;
    if (node.type.name === 'carveMedia' || Object.values(node.attrs).some(value => value != null)) return { node, pos: $from.before(depth) };
  }
  return { node: $from.parent, pos: $from.depth ? $from.before() : -1 };
}

export function inspectedNode(editor: Editor) {
  return inspectorTarget(editor).node;
}

/** Serialize the current editor document to Carve markup. `losses` takes what the source cannot hold. */
export function editorToCarve(editor: Editor, losses?: SaveLoss[]): string {
  return writeDocument(editor.getJSON(), loaded.get(editor), losses);
}

/** A node's kit `carve` attribute with its tree `id` and classes (space-separated) replaced; empty values remove them. */
export function withTreeAttributes<T extends Record<string, object | string | number | boolean | null | undefined>>(
  carve: T & TreeMetadata, id: string, classes: string,
): (Omit<T, 'attrs'> & TreeMetadata) | null;
export function withTreeAttributes(carve: TreeMetadata | null, id: string, classes: string): TreeMetadata | null;
export function withTreeAttributes(carve: TreeMetadata | null, id: string, classes: string): TreeMetadata | null {
  const treeAttrs = { ...carve?.attrs };
  delete treeAttrs.id;
  delete treeAttrs.classes;
  if (id.trim()) treeAttrs.id = id.trim();
  if (classes.trim()) treeAttrs.classes = classes.trim().split(/\s+/);
  const next: TreeMetadata = { ...carve };
  delete next.attrs;
  if (Object.keys(treeAttrs).length) next.attrs = treeAttrs;
  return Object.keys(next).length ? next : null;
}

/** Toggle an ordered list. */
export function toggleOrderedList(editor: Editor): boolean {
  return editor.chain().focus().toggleOrderedList().run();
}

/** Serialize an arbitrary ProseMirror/Tiptap JSON doc in the kit's schema. */
export function jsonToCarve(json: JSONContent): string {
  return writeDocument(json);
}
