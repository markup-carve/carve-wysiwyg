/**
 * Carve WYSIWYG app entry point.
 *
 * Layout:
 *   - left:   the Tiptap visual editor (carve-grammars kit, editor.ts) + a toolbar
 *   - middle: live Carve source (read-only, updates on every edit) and an
 *             import box + "Load Carve" button (Carve -> editor round trip)
 *   - right:  rendered HTML preview (carve-js) of the current Carve source
 */
import '@markup-carve/carve-grammars/diff/carve-diff.css';
import '@markup-carve/carve-css';
import 'highlight.js/styles/github-dark.css';
import '@markup-carve/carve-grammars/shiki/table-tokens.css';
import 'katex/dist/katex.min.css';
import './style.css';
import { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import hljs from 'highlight.js/lib/common';
import katex from 'katex';
import carveHighlight from '@markup-carve/carve-grammars/highlightjs/carve.js';
import { csv, tsv } from '@markup-carve/carve-grammars/highlightjs/delimited.js';
import { applyLanguageDiff } from '@markup-carve/carve-grammars/diff';
import { lint } from '@markup-carve/carve';
import { type InspectorAttributes, applyInspectedAttributes, canonicalCarve, carveToEditorDocument, createCarveEditor, editorToCarve, editTable, insertCarve, inspectedNode, inspectorTreeFields, isInspectorField, onInspectorUpdate, type SaveLoss, readInspectorFields, selectionHidden, setCarveDocument, setEditorFrontmatter, toggleOrderedList } from './editor';
import { carveCommentCount, carveHeadingTargets, carveToHtmlRaw, DIAGRAM_LANGUAGES } from './carve-import';
import { AUTHORING_RECIPES, lineDiff, recipeById } from './authoring';
import { SAMPLE } from './sample';
import { inListTable, type TableEdit } from './list-table';
import { isLintHint, lintPositions } from './lint-findings';
import { isDiffPre } from './diff-fence';
import { upgradeOffer, type UpgradeOffer } from './upgrade-offer';
import { disposeDiagrams, renderDiagrams, showDiagramError } from './diagrams';
import { enhanceMediaEmbeds } from './media-embed';

hljs.registerLanguage('csv', csv);
hljs.registerLanguage('tsv', tsv);
hljs.registerLanguage('carve', carveHighlight);

const $ = (sel: string): HTMLElement => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`missing element: ${sel}`);
  return el as HTMLElement;
};

const editorEl = $('#editor');
const sourceEl = $('#carve-source') as HTMLTextAreaElement;
const previewEl = $('#html-preview');
const importEl = $('#carve-import') as HTMLTextAreaElement;
const themeButton = $('#toggle-theme') as HTMLButtonElement;
themeButton.addEventListener('click', () => {
  const light = document.documentElement.dataset.theme !== 'light';
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  themeButton.textContent = light ? '☾ Dark' : '☀ Light';
  themeButton.setAttribute('aria-label', `Use ${light ? 'dark' : 'light'} theme`);
});

let editor: Editor;
let loadedSource = '';
let selectedRecipeId = '';

function highlightFrontmatter(source: string, format: string): string {
  const language = format === 'yml' ? 'yaml' : format;
  if (!hljs.getLanguage(language)) return source
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return hljs.highlight(source, { language }).value;
}

function enhanceFrontmatterEditors(): void {
  editorEl.querySelectorAll<HTMLTextAreaElement>('.carve-frontmatter-raw textarea').forEach(raw => {
    let shell = raw.closest<HTMLElement>('.carve-frontmatter-raw-editor');
    let code = shell?.querySelector<HTMLElement>('code');
    if (!shell || !code) {
      shell = document.createElement('div');
      shell.className = 'carve-frontmatter-raw-editor';
      const highlighted = document.createElement('pre');
      highlighted.className = 'carve-frontmatter-highlight hljs';
      highlighted.setAttribute('aria-hidden', 'true');
      code = document.createElement('code');
      highlighted.append(code);
      raw.before(shell);
      shell.append(highlighted, raw);
      raw.addEventListener('input', enhanceFrontmatterEditors);
      raw.addEventListener('scroll', () => {
        highlighted.scrollTop = raw.scrollTop;
        highlighted.scrollLeft = raw.scrollLeft;
      });
    }
    const label = raw.closest('.carve-frontmatter-raw')?.firstChild?.textContent ?? 'Raw YAML';
    const format = label.replace(/^Raw\s+/i, '').trim().toLowerCase() || 'yaml';
    code.className = `language-${format}`;
    const html = highlightFrontmatter(raw.value, format);
    if (code.innerHTML !== html) code.innerHTML = html;
  });
}
let previewRevision = 0;
let mermaidLoader: Promise<(typeof import('mermaid'))['default']> | undefined;
let mermaidTimer: number | undefined;
let mermaidQueue = Promise.resolve();

function loadMermaid(): Promise<(typeof import('mermaid'))['default']> {
  mermaidLoader ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'dark' });
    return mermaid;
  });
  return mermaidLoader;
}

function showMermaidError(node: HTMLElement, error: unknown): void {
  showDiagramError(node, 'Mermaid', error);
}

let diagramTimer: number | undefined;

function scheduleDiagrams(revision: number): void {
  window.clearTimeout(diagramTimer);
  diagramTimer = window.setTimeout(() => {
    if (revision === previewRevision) void renderDiagrams(previewEl, () => revision === previewRevision);
  }, 250);
}

function scheduleMermaid(revision: number): void {
  window.clearTimeout(mermaidTimer);
  mermaidTimer = window.setTimeout(() => {
    mermaidQueue = mermaidQueue.catch(() => undefined).then(async () => {
      if (revision !== previewRevision) return;
      const nodes = [...previewEl.querySelectorAll<HTMLElement>('pre.mermaid')];
      if (!nodes.length) return;
      let mermaid: Awaited<ReturnType<typeof loadMermaid>>;
      try {
        mermaid = await loadMermaid();
      } catch (error) {
        if (revision === previewRevision) nodes.filter(node => node.isConnected).forEach(node => showMermaidError(node, error));
        return;
      }
      if (revision !== previewRevision) return;
      for (const node of nodes) {
        if (revision !== previewRevision || !node.isConnected) return;
        try {
          await mermaid.run({ nodes: [node], suppressErrors: false });
        } catch (error) {
          if (revision !== previewRevision || !node.isConnected) return;
          showMermaidError(node, error);
        }
      }
    });
  }, 250);
}

/** What the last paste left out. */
let pasteLosses: readonly string[] = [];

function refreshOutputs(carve: string, losses: readonly SaveLoss[] = []): void {
  enhanceFrontmatterEditors();
  const revision = ++previewRevision;
  sourceEl.value = carve;
  $('#diff-output').textContent = lineDiff(loadedSource, carve);
  const findings = lint(carve);
  const lintEl = $('#lint-results');
  lintEl.replaceChildren();
  losses.forEach(loss => {
    const item = document.createElement('li');
    item.className = 'save-loss';
    item.textContent = `Not saved as shown: ${loss.message}.`;
    lintEl.append(item);
  });
  pasteLosses.forEach(loss => {
    const item = document.createElement('li');
    item.className = 'save-loss';
    item.textContent = `Not pasted as shown: ${loss}.`;
    lintEl.append(item);
  });
  if (!findings.length && !losses.length && !pasteLosses.length) {
    const item = document.createElement('li');
    item.className = 'lint-ok';
    item.textContent = 'No lint findings.';
    lintEl.append(item);
  } else {
    const positions = lintPositions(findings.length ? carve : '');
    findings.forEach(finding => {
      const item = document.createElement('li');
      if (isLintHint(finding)) item.className = 'lint-hint';
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = positions.label(finding);
      const range = positions.range(finding);
      button.addEventListener('click', () => {
        sourceEl.focus();
        sourceEl.setSelectionRange(range.start, range.end);
      });
      item.append(button);
      lintEl.append(item);
    });
  }
  try {
    disposeDiagrams();
    previewEl.innerHTML = carveToHtmlRaw(carve);
    previewEl.querySelectorAll<HTMLElement>('.math[role="math"]').forEach(math => {
      const wrapped = math.textContent ?? '';
      const match = wrapped.match(/^\\\(([\s\S]*)\\\)$/) ?? wrapped.match(/^\\\[([\s\S]*)\\\]$/);
      const tex = match?.[1] ?? wrapped;
      katex.render(tex, math, {
        displayMode: math.classList.contains('display'),
        throwOnError: false,
        strict: 'warn',
      });
    });
    previewEl.querySelectorAll<HTMLElement>('pre[data-language]').forEach(pre => {
      if (DIAGRAM_LANGUAGES.has(pre.dataset.language ?? '')) return;
      const code = pre.querySelector<HTMLElement>('code[class*="language-"]');
      const requestedLanguage = pre.dataset.language ?? '';
      if (code && isDiffPre(pre)) {
        // A {.diff} language fence: keep the language highlighting and present
        // the leading +/-/space markers, via the shared carve-grammars helper.
        const highlightLine = hljs.getLanguage(requestedLanguage)
          ? (body: string) => hljs.highlight(body, { language: requestedLanguage }).value
          : undefined;
        applyLanguageDiff(code, highlightLine);
      } else if (code && hljs.getLanguage(requestedLanguage)) {
        hljs.highlightElement(code);
      }
      const toolbar = document.createElement('span');
      toolbar.className = 'preview-code-toolbar';
      const language = document.createElement('span');
      language.className = 'preview-code-language';
      language.textContent = pre.dataset.language ?? '';
      const copy = document.createElement('button');
      copy.className = 'preview-code-copy';
      copy.type = 'button';
      copy.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 8V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-3m-8-8h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h3Z"/></svg>';
      copy.setAttribute('aria-label', `Copy ${language.textContent || 'code'} to clipboard`);
      const status = document.createElement('span');
      status.className = 'visually-hidden';
      status.setAttribute('role', 'status');
      let resetTimer: number | undefined;
      copy.addEventListener('click', async () => {
        const source = pre.querySelector('code')?.textContent ?? pre.textContent ?? '';
        window.clearTimeout(resetTimer);
        try {
          await navigator.clipboard.writeText(source);
          copy.classList.add('is-copied');
          copy.classList.remove('has-error');
          status.textContent = 'Copied to clipboard';
        } catch {
          copy.classList.add('has-error');
          status.textContent = 'Copy failed';
        }
        resetTimer = window.setTimeout(() => {
          copy.classList.remove('is-copied', 'has-error');
          status.textContent = '';
        }, 1400);
      });
      toolbar.append(language, copy, status);
      const wrapper = document.createElement('div');
      wrapper.className = 'preview-code-block';
      pre.replaceWith(wrapper);
      wrapper.append(pre, toolbar);
    });
    enhanceMediaEmbeds(previewEl);
    scheduleMermaid(revision);
    scheduleDiagrams(revision);
  } catch (err) {
    previewEl.textContent = `Preview error: ${(err as Error).message}`;
  }
}

/** Load Carve source into the editor (import direction). */
function loadCarve(source: string): void {
  // setCarveDocument, not setContent: it keeps the source, so an unedited
  // document writes back byte for byte (editor.ts). Outputs are refreshed below.
  setCarveDocument(editor, carveToEditorDocument(source));
  loadedSource = source;
  pasteLosses = [];
  const losses: SaveLoss[] = [];
  refreshOutputs(editorToCarve(editor, losses), losses);
  updateCommentToggle();
}

editor = createCarveEditor({
  element: editorEl,
  onUpdate: refreshOutputs,
  onPaste(losses) {
    if (!losses.length && !pasteLosses.length) return;
    pasteLosses = losses;
    // A paste of nothing but lost content changes no document.
    queueMicrotask(() => {
      const unsaved: SaveLoss[] = [];
      refreshOutputs(editorToCarve(editor, unsaved), unsaved);
    });
  },
});
new MutationObserver(enhanceFrontmatterEditors).observe(editorEl, { childList: true, subtree: true });
enhanceFrontmatterEditors();

const commentToggle = $('#toggle-comments') as HTMLButtonElement;
let commentsVisible = true;

function commentCount(): number {
  return carveCommentCount(editorToCarve(editor));
}

function updateCommentToggle(): void {
  const count = commentCount();
  commentToggle.textContent = `${commentsVisible ? '◉' : '○'} Comments${count ? ` (${count})` : ''}`;
  commentToggle.setAttribute('aria-pressed', String(commentsVisible));
  commentToggle.title = `${commentsVisible ? 'Hide' : 'Show'} ${count || ''} editorial comment${count === 1 ? '' : 's'}`.replace(/\s+/g, ' ');
}

commentToggle.addEventListener('click', () => {
  commentsVisible = !commentsVisible;
  editorEl.classList.toggle('comments-hidden', !commentsVisible);
  updateCommentToggle();
});
editor.on('update', updateCommentToggle);
updateCommentToggle();

/** Canonical markup the editor would write for `source`. */
function editableSource(source: string): string {
  return canonicalCarve(source);
}

// Rich structure palette --------------------------------------------------
const dialog = $('#insert-dialog') as HTMLDialogElement;
const recipeError = dialog.querySelector<HTMLElement>('#recipe-error')!;
const recipeList = $('#recipe-list');
const recipeEditor = $('#recipe-editor');
const recipeFields = $('#recipe-fields');
const recipeSearch = $('#recipe-search') as HTMLInputElement;
const recipePreview = $('#recipe-preview') as HTMLTextAreaElement;

function recipeValues(): Record<string, string> {
  return Object.fromEntries(
    [...recipeFields.querySelectorAll<HTMLInputElement>('input, textarea')]
      .map(input => [input.name, input.value]),
  );
}

function updateRecipePreview(): void {
  recipeError.textContent = '';
  const recipe = recipeById(selectedRecipeId);
  if (recipe) recipePreview.value = editableSource(recipe.source(recipeValues()));
}

function chooseRecipe(id: string): void {
  const recipe = recipeById(id);
  if (!recipe) return;
  selectedRecipeId = id;
  recipeList.hidden = true;
  $('#recipe-search-label').hidden = true;
  recipeEditor.hidden = false;
  $('#recipe-name').textContent = recipe.label;
  $('#recipe-description').textContent = recipe.description;
  recipeFields.replaceChildren();
  recipe.fields.forEach(field => {
    const label = document.createElement('label');
    label.textContent = field.label;
    const input = field.name === 'body' || field.name === 'entry'
      ? document.createElement('textarea') : document.createElement('input');
    input.name = field.name;
    input.value = field.value;
    input.required = field.required ?? false;
    input.addEventListener('input', updateRecipePreview);
    label.append(input);
    recipeFields.append(label);
  });
  const targetPicker = $('#target-picker');
  targetPicker.hidden = id !== 'crossref';
  if (id === 'crossref') {
    const select = $('#target-select') as HTMLSelectElement;
    select.replaceChildren();
    carveHeadingTargets(editorToCarve(editor)).forEach(target => {
      const option = document.createElement('option');
      option.value = target.id;
      option.textContent = `${target.id} (${target.type})`;
      select.append(option);
    });
    const useTarget = (): void => {
      const target = recipeFields.querySelector<HTMLInputElement>('[name="target"]');
      if (target && select.value) target.value = select.value;
      updateRecipePreview();
    };
    select.onchange = useTarget;
    useTarget();
  }
  updateRecipePreview();
  recipeFields.querySelector<HTMLElement>('input, textarea')?.focus();
}

function showRecipeList(): void {
  selectedRecipeId = '';
  recipeList.hidden = false;
  $('#recipe-search-label').hidden = false;
  recipeEditor.hidden = true;
  recipeList.replaceChildren();
  const query = recipeSearch.value.toLowerCase();
  let group = '';
  const groupOrder = [...new Set(AUTHORING_RECIPES.map(recipe => recipe.group))];
  AUTHORING_RECIPES.filter(recipe =>
    `${recipe.label} ${recipe.group} ${recipe.description}`.toLowerCase().includes(query),
  ).sort((a, b) => groupOrder.indexOf(a.group) - groupOrder.indexOf(b.group)).forEach(recipe => {
    if (recipe.group !== group) {
      group = recipe.group;
      const heading = document.createElement('h3');
      heading.textContent = group;
      recipeList.append(heading);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = `<strong>${recipe.label}</strong><span>${recipe.description}</span>`;
    button.addEventListener('click', () => chooseRecipe(recipe.id));
    recipeList.append(button);
  });
}

function openInsert(): void {
  recipeSearch.value = '';
  showRecipeList();
  dialog.showModal();
  recipeSearch.focus();
}

function openMetadata(): void {
  const summary = editorEl.querySelector<HTMLButtonElement>('.carve-frontmatter-summary');
  if (!summary) {
    openInsert();
    chooseRecipe('metadata');
    return;
  }
  if (summary.getAttribute('aria-expanded') !== 'true') summary.click();
  summary.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function openCodeBlock(): void {
  openInsert();
  chooseRecipe('code-block');
}

$('#open-code-block').addEventListener('click', () => {
  if (editor.isActive('codeBlock')) editor.chain().focus().toggleCodeBlock().run();
  else openCodeBlock();
});
$('#open-metadata').addEventListener('click', openMetadata);
$('#open-insert').addEventListener('click', openInsert);
$('#recipe-back').addEventListener('click', showRecipeList);
recipeSearch.addEventListener('input', showRecipeList);
function insertSelectedRecipe(): void {
  const recipe = recipeById(selectedRecipeId);
  if (!recipe) return;
  const invalid = recipeFields.querySelector<HTMLInputElement>(':invalid');
  if (invalid) { invalid.reportValidity(); return; }
  const source = editableSource(recipe.source(recipeValues()));
  if (recipe.id === 'metadata') {
    // A document has one front matter: the recipe replaces it rather than inserting a second.
    setEditorFrontmatter(editor, source);
  } else if (!insertCarve(editor, source)) {
    const error = recipeError;
    error.textContent = 'Cannot insert here. Copy your input before choosing another position.';
    error.scrollIntoView({ block: 'nearest' });
    return;
  }
  dialog.close();
  editor.view.focus();
  editor.commands.scrollIntoView();
}
dialog.querySelector('form')!.addEventListener('submit', event => {
  event.preventDefault();
  const submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null;
  if (submitter?.value === 'cancel') dialog.close('cancel');
  else if (selectedRecipeId) insertSelectedRecipe();
});
document.addEventListener('keydown', event => {
  if (event.altKey && event.shiftKey && event.code === 'KeyK') {
    event.preventDefault();
    if (!dialog.open) openInsert();
  }
});

// Selection-aware node attribute inspector -------------------------------
const inspector = $('#node-inspector');
const inspectorFields = $('#inspector-fields');
let inspectedType = '';

const taskControl = $('#inspector-task');
const taskStateSelect = $('#task-state') as HTMLSelectElement;

/** The task item holding the selection, with its document position. */
function selectedTaskItem(): { pos: number; node: ProseMirrorNode } | null {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === 'taskItem') return { pos: $from.before(depth), node };
  }
  return null;
}

function syncTaskState(): void {
  const task = selectedTaskItem();
  taskControl.hidden = !task;
  if (!task) return;
  const checked = Boolean(task.node.attrs.checked);
  const mark: string | undefined = task.node.attrs.carve?.task?.mark;
  // A click on the box changes `checked` only, and that is what is saved then.
  taskStateSelect.value = mark !== undefined && /^[xX]$/.test(mark) === checked ? mark : checked ? 'x' : ' ';
}

taskStateSelect.addEventListener('change', () => {
  const task = selectedTaskItem();
  if (!task) return;
  const state = taskStateSelect.value;
  editor.chain().focus().command(({ tr }) => {
    tr.setNodeMarkup(task.pos, undefined, {
      ...task.node.attrs,
      checked: state === 'x',
      // The kit keeps the task mark in the tree fields of the item.
      carve: { ...task.node.attrs.carve, task: { mark: state } },
    });
    return true;
  }).run();
});

function inspectSelection(): void {
  syncTaskState();
  const node = inspectedNode(editor);
  inspectedType = node.type.name;
  inspectorFields.replaceChildren();
  $('#inspector-help').textContent = `Editing ${inspectedType}. Empty values remove optional attributes.`;
  // Selected atoms can carry source or derived fields that a generic input cannot round-trip.
  const direct = editor.state.selection instanceof NodeSelection && !editor.state.selection.node.isInline;
  const entries = direct ? []
    : Object.entries(node.attrs).filter(([name]) => isInspectorField(name));
  // The kit keeps a node's `{#id .class}` in the tree attributes of its `carve` attribute.
  const treeAttrs = inspectorTreeFields(node);
  const supportsTreeAttrs = !direct || ['carveRawBlock', 'carveDiv'].includes(node.type.name);
  if (supportsTreeAttrs && 'carve' in node.attrs) {
    entries.unshift(['carve:class', treeAttrs.classes], ['carve:id', treeAttrs.id]);
  }
  if (!entries.length) {
    $('#inspector-help').textContent = `${inspectedType} has no editable attributes.`;
    return;
  }
  entries.forEach(([name, value]) => {
    const label = document.createElement('label');
    label.textContent = name.replace(/^carve:/, '');
    if (name === 'textAlign') {
      const select = document.createElement('select');
      select.name = name;
      [['', 'Inherit/default'], ['left', 'Left'], ['center', 'Center'], ['right', 'Right']]
        .forEach(([optionValue, text]) => {
          const option = document.createElement('option');
          option.value = optionValue;
          option.textContent = text;
          option.selected = optionValue === (value ?? '');
          select.append(option);
        });
      label.append(select);
      inspectorFields.append(label);
      return;
    }
    const input = document.createElement('input');
    input.name = name;
    input.value = value == null ? '' : String(value);
    label.append(input);
    inspectorFields.append(label);
  });
  const save = document.createElement('button');
  save.type = 'submit';
  save.className = 'primary';
  save.textContent = 'Apply attributes';
  inspectorFields.append(save);
}

inspectorFields.addEventListener('submit', event => {
  event.preventDefault();
  const attrs: InspectorAttributes = { fields: readInspectorFields(inspectorFields) };
  const id = inspectorFields.querySelector<HTMLInputElement>('input[name="carve:id"]');
  const classes = inspectorFields.querySelector<HTMLInputElement>('input[name="carve:class"]');
  if (id && classes) {
    const node = inspectedNode(editor);
    if (node.type.name !== inspectedType) return;
    attrs.tree = { id: id.value, classes: classes.value };
  }
  applyInspectedAttributes(editor, attrs);
  editor.commands.scrollIntoView();
  inspectSelection();
});
$('#toggle-inspector').addEventListener('click', () => {
  inspector.hidden = !inspector.hidden;
  $('#toggle-inspector').setAttribute('aria-expanded', String(!inspector.hidden));
  if (!inspector.hidden) {
    inspectSelection();
    $('#close-inspector').focus();
  }
});
function closeInspector(): void {
  inspector.hidden = true;
  $('#toggle-inspector').setAttribute('aria-expanded', 'false');
  $('#toggle-inspector').focus();
}
$('#close-inspector').addEventListener('click', closeInspector);
inspector.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeInspector();
  }
});
onInspectorUpdate(editor,
  () => { if (!inspector.hidden) inspectSelection(); },
  () => { if (!inspector.hidden) syncTaskState(); },
);

// Toolbar wiring -----------------------------------------------------------
const toolbarActions: Record<string, () => void> = {
  bold: () => editor.chain().focus().toggleBold().run(),
  italic: () => editor.chain().focus().toggleItalic().run(),
  underline: () => editor.chain().focus().toggleUnderline().run(),
  strike: () => editor.chain().focus().toggleStrike().run(),
  highlight: () => editor.chain().focus().toggleMark('highlight').run(),
  superscript: () => editor.chain().focus().toggleMark('superscript').run(),
  subscript: () => editor.chain().focus().toggleMark('subscript').run(),
  insert: () => editor.chain().focus().toggleMark('carveInsert').run(),
  delete: () => editor.chain().focus().toggleMark('carveDelete').run(),
  code: () => editor.chain().focus().toggleCode().run(),
  h1: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
  h2: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
  h3: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
  h4: () => editor.chain().focus().toggleHeading({ level: 4 }).run(),
  h5: () => editor.chain().focus().toggleHeading({ level: 5 }).run(),
  h6: () => editor.chain().focus().toggleHeading({ level: 6 }).run(),
  bulletList: () => editor.chain().focus().toggleBulletList().run(),
  orderedList: () => toggleOrderedList(editor),
  taskList: () => editor.chain().focus().toggleTaskList().run(),
  blockquote: () => editor.chain().focus().toggleBlockquote().run(),
  link: () => {
    const url = window.prompt('Link URL:', editor.getAttributes('link').href ?? '');
    if (url === null) return;
    if (url) {
      editor.chain().focus().setLink({ href: url }).run();
    } else {
      editor.chain().focus().unsetLink().run();
    }
  },
};

const toolbarActive: Record<string, () => boolean> = {
  bold: () => editor.isActive('bold'),
  italic: () => editor.isActive('italic'),
  underline: () => editor.isActive('underline'),
  strike: () => editor.isActive('strike'),
  highlight: () => editor.isActive('highlight'),
  superscript: () => editor.isActive('superscript'),
  subscript: () => editor.isActive('subscript'),
  insert: () => editor.isActive('carveInsert'),
  delete: () => editor.isActive('carveDelete'),
  code: () => editor.isActive('code'),
  h1: () => editor.isActive('heading', { level: 1 }),
  h2: () => editor.isActive('heading', { level: 2 }),
  h3: () => editor.isActive('heading', { level: 3 }),
  h4: () => editor.isActive('heading', { level: 4 }),
  h5: () => editor.isActive('heading', { level: 5 }),
  h6: () => editor.isActive('heading', { level: 6 }),
  bulletList: () => editor.isActive('bulletList'),
  orderedList: () => editor.isActive('orderedList'),
  taskList: () => editor.isActive('taskList'),
  blockquote: () => editor.isActive('blockquote'),
  link: () => editor.isActive('link'),
};

const alignButtons = document.querySelectorAll<HTMLButtonElement>('[data-align]');
alignButtons.forEach(button => button.addEventListener('click', () => {
  // A tab switch moves no cursor: a table left in a hidden panel must not change unseen.
  if (selectionHidden(editor)) return;
  editor.chain().focus().alignColumn(button.dataset.align as 'left' | 'center' | 'right').run();
}));

const tableButtons = document.querySelectorAll<HTMLButtonElement>('[data-table]');
tableButtons.forEach(button => button.addEventListener('click', () => { editTable(editor, button.dataset.table as TableEdit); }));

const codeBlockButton = $('#open-code-block') as HTMLButtonElement;

function updateToolbarState(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => {
    button.setAttribute('aria-pressed', String(toolbarActive[button.dataset.action!]?.() ?? false));
  });
  codeBlockButton.setAttribute('aria-pressed', String(editor.isActive('codeBlock')));
  const inTable = editor.isActive('table');
  alignButtons.forEach(button => { button.disabled = !inTable; });
  const editable = inTable || inListTable(editor.state);
  tableButtons.forEach(button => { button.disabled = !editable; });
}

const toolbarCommands: Record<string, () => void> = {
  horizontalRule: () => editor.chain().focus().setHorizontalRule().run(),
  hardBreak: () => editor.chain().focus().setHardBreak().run(),
};
document.querySelectorAll<HTMLButtonElement>('[data-command]').forEach(btn => {
  btn.addEventListener('click', () => toolbarCommands[btn.dataset.command!]?.());
});

document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const action = btn.dataset.action!;
    toolbarActions[action]?.();
  });
});
editor.on('selectionUpdate', updateToolbarState);
editor.on('transaction', updateToolbarState);
updateToolbarState();

const upgradeOfferEl = $('#upgrade-offer');
const upgradeApply = $('#upgrade-apply') as HTMLButtonElement;
let pendingUpgrade: UpgradeOffer | null = null;
let upgradeRequest = 0;

function closeUpgradeOffer(): void {
  upgradeRequest++;
  pendingUpgrade = null;
  upgradeOfferEl.hidden = true;
}

$('#load-carve').addEventListener('click', () => {
  closeUpgradeOffer();
  loadCarve(importEl.value);
});

// Runs only on request: the upgrade reads every input as 0.1 and would escape a 0.2 `=` heading.
$('#upgrade-carve').addEventListener('click', async () => {
  const request = ++upgradeRequest;
  const source = importEl.value;
  const { upgrade } = await import('@markup-carve/carve/upgrade');
  if (request !== upgradeRequest) return;
  const offer = upgradeOffer(upgrade(source));
  pendingUpgrade = offer?.writable ? offer : null;
  $('#upgrade-summary').textContent = !offer
    ? 'The upgrade changes nothing: this source reads the same in Carve 0.2.'
    : offer.writable
      ? 'The upgrade rewrites this Carve 0.1 source.'
      : offer.output !== source
        ? 'The upgrade could not verify its output. Review these rows and fix the source by hand:'
        : 'The upgrade rewrites nothing, but these rows need a look by hand:';
  $('#upgrade-rows').replaceChildren(...(offer?.rows ?? []).map(row => {
    const item = document.createElement('li');
    item.textContent = row;
    return item;
  }));
  upgradeApply.hidden = !pendingUpgrade;
  upgradeOfferEl.hidden = false;
});

upgradeApply.addEventListener('click', () => {
  if (!pendingUpgrade) return;
  importEl.value = pendingUpgrade.output;
  closeUpgradeOffer();
  loadCarve(importEl.value);
});
$('#upgrade-dismiss').addEventListener('click', closeUpgradeOffer);
importEl.addEventListener('input', closeUpgradeOffer);

// Initial content ----------------------------------------------------------
importEl.value = SAMPLE;
loadCarve(SAMPLE);
