/**
 * Content pasted or dropped from another program.
 *
 * Its HTML is reduced to what it says, without the styles, classes and wrappers of the program, and read by the
 * engine's importer, which knows more of Carve than the editor's own HTML rules. A copy from this editor, or from
 * another ProseMirror one, does not come here.
 */
import { Extension, type JSONContent } from '@tiptap/core';
import { DOMParser as SchemaParser, Fragment, type Node as ProseMirrorNode, type ParseOptions, type Schema, Slice } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import * as carve from '@markup-carve/carve';
import { carveToProseMirror } from '@markup-carve/carve-grammars/tiptap';
import { openEmptyCells } from './list-table';

/** Something in the pasted HTML that has no place in the document. */
export type PasteLoss = string;

const BLOCKS = 'p, div, ul, ol, dl, pre, blockquote, table, h1, h2, h3, h4, h5, h6, hr, figure, details';
/** Wrappers that only lay out a page. */
const LAYOUT = 'div, section, article, main, header, footer, nav, aside, address, center, hgroup, form, fieldset';
/** Elements with no Carve counterpart whose text is all that counts. */
const BARE = 'font, big, small, tt, var, samp, cite, time, label, bdi';
const KEPT: Record<string, readonly string[]> = {
  '*': ['lang', 'title'],
  a: ['href'], img: ['src', 'alt', 'width', 'height'], ol: ['start', 'type', 'reversed'], li: ['value'], input: ['type', 'checked'],
  td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'], video: ['src'], audio: ['src'], iframe: ['src'],
};

function unwrap(element: Element): void {
  element.replaceWith(...element.childNodes);
}

/** Put the content of `element` into a new element of its own, inside. Spaces at its edges stay outside. */
function wrapContent(element: Element, name: string): void {
  const wrapper = element.ownerDocument.createElement(name);
  wrapper.append(...element.childNodes);
  element.append(wrapper);
  const { firstChild, lastChild } = wrapper;
  if (name === 'code' || firstChild?.nodeType !== 3 || lastChild?.nodeType !== 3) return;
  const [before] = /^\s*/.exec((firstChild as Text).data) ?? [''];
  (firstChild as Text).data = (firstChild as Text).data.slice(before.length);
  const [after] = /\s*$/.exec((lastChild as Text).data) ?? [''];
  (lastChild as Text).data = (lastChild as Text).data.slice(0, (lastChild as Text).data.length - after.length);
  wrapper.before(before);
  wrapper.after(after);
}

const all = (root: ParentNode, selector: string): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(selector));

const styleOf = (element: Element, name: string): string =>
  new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(element.getAttribute('style') ?? '')?.[1].trim().toLowerCase() ?? '';

/** Office programs write formatting as styles. */
function readStyles(root: HTMLElement): void {
  for (const element of all(root, '[style]')) {
    const weight = styleOf(element, 'font-weight');
    // Google Docs wraps every copy in a <b> that is not bold.
    if (/^(b|strong)$/i.test(element.tagName) && /^(normal|[1-4]00)$/.test(weight)) {
      unwrap(element);
      continue;
    }
    if (!/^(span|font|a)$/i.test(element.tagName) || !element.textContent?.trim()) continue;
    const line = `${styleOf(element, 'text-decoration')} ${styleOf(element, 'text-decoration-line')}`;
    const align = styleOf(element, 'vertical-align');
    const marks: Array<[string, boolean]> = [
      ['strong', /^(bold|bolder|[6-9]00)$/.test(weight) && !element.closest('b, strong, th, h1, h2, h3, h4, h5, h6')],
      ['em', /^(italic|oblique)/.test(styleOf(element, 'font-style')) && !element.closest('i, em')],
      ['u', line.includes('underline') && !element.closest('a, u, ins')],
      ['s', line.includes('line-through') && !element.closest('s, strike, del')],
      ['sup', align === 'super'], ['sub', align === 'sub'],
    ];
    for (const [name, wanted] of marks) if (wanted) wrapContent(element, name);
  }
}

/** Word writes a list as paragraphs that start with their marker. */
function readWordLists(root: HTMLElement): void {
  const items = all(root, 'p').filter(element => /mso-list:\s*l\d+\s+level\d+/i.test(element.getAttribute('style') ?? ''));
  let previous: Element | null = null;
  let open: Array<{ level: number; list: HTMLElement }> = [];
  for (const paragraph of items) {
    const page = paragraph.ownerDocument;
    const level = Number(/level(\d+)/i.exec(paragraph.getAttribute('style') ?? '')?.[1] ?? 1);
    const label = all(paragraph, 'span').find(span => /mso-list:\s*ignore/i.test(span.getAttribute('style') ?? ''));
    const marker = /^\W*(\d+|[a-z]+)[.)]/i.exec(label?.textContent?.trim() ?? '')?.[1];
    label?.remove();
    if (previous === null || paragraph.previousElementSibling !== previous) open = [];
    while (open.length && open[open.length - 1].level > level) open.pop();
    let top = open[open.length - 1];
    if (!top || top.level < level) {
      const list = page.createElement(marker === undefined ? 'ul' : 'ol');
      if (marker !== undefined && /^\d+$/.test(marker) && marker !== '1') list.setAttribute('start', marker);
      if (marker !== undefined && /^[a-z]$/i.test(marker)) list.setAttribute('type', marker === marker.toLowerCase() ? 'a' : 'A');
      if (top) (top.list.lastElementChild ?? top.list).append(list);
      else {
        paragraph.before(list);
        previous = list;
      }
      top = { level, list };
      open.push(top);
    }
    const item = page.createElement('li');
    item.append(...paragraph.childNodes);
    paragraph.remove();
    top.list.append(item);
  }
}

function readLists(root: HTMLElement): void {
  readWordLists(root);
  // Google Docs puts a nested list beside its item instead of into it.
  for (const list of all(root, 'ul > ul, ul > ol, ol > ul, ol > ol')) if (list.previousElementSibling?.matches('li')) list.previousElementSibling.append(list);
  all(root, 'li > p[role="presentation"]').forEach(unwrap);
  for (const item of all(root, 'li[role="checkbox"]')) {
    all(item, 'img').forEach(image => image.remove());
    all(item, 'p').forEach(unwrap);
    const box = item.ownerDocument.createElement('input');
    box.type = 'checkbox';
    if (item.getAttribute('aria-checked') === 'true') box.setAttribute('checked', '');
    item.prepend(box);
  }
}

function readTables(root: HTMLElement): void {
  for (const cell of all(root, 'td, th')) {
    const align = (element: Element): string => styleOf(element, 'text-align') || (element.getAttribute('align') ?? '').toLowerCase();
    const inner = Array.from(cell.children).map(align);
    const own = inner.length && inner.every(value => value !== '' && value === inner[0]) ? inner[0] : align(cell);
    cell.removeAttribute('style');
    if (own === 'right' || own === 'center') cell.setAttribute('style', `text-align:${own}`);
    if (cell.children.length === 1 && cell.children[0].matches('p') && cell.textContent?.trim() === cell.children[0].textContent?.trim()) unwrap(cell.children[0]);
  }
  all(root, 'colgroup').forEach(group => group.remove());
}

/** Reduce the HTML of another program to what it says, in the elements that the importer reads. Returns what that changes. */
export function cleanPaste(root: HTMLElement): PasteLoss[] {
  const losses: PasteLoss[] = [];
  const office = /\bmso-|urn:schemas-microsoft-com|content="LibreOffice/i.test(root.innerHTML);
  const comments = root.ownerDocument.createTreeWalker(root, 128);
  const found: Node[] = [];
  while (comments.nextNode()) found.push(comments.currentNode);
  found.forEach(node => node.parentNode?.removeChild(node));
  all(root, 'style, script, meta, link, title, base, noscript, template, button, br.Apple-interchange-newline, a svg, svg[aria-hidden="true"]').forEach(element => element.remove());
  readStyles(root);
  readLists(root);
  // Every item of an office list holds a paragraph, which says nothing about its spacing.
  if (office) for (const only of all(root, 'li > p')) if (!Array.from(only.parentElement?.children ?? []).some(other => other !== only && !other.matches('ul, ol'))) unwrap(only);
  readTables(root);
  for (const section of all(root, 'details').reverse()) {
    losses.push('a collapsible section is pasted open');
    all(section, 'summary').forEach(summary => {
      const paragraph = summary.ownerDocument.createElement('p');
      paragraph.append(...summary.childNodes);
      summary.replaceWith(paragraph);
    });
    unwrap(section);
  }
  for (const quote of all(root, 'q')) {
    quote.prepend('“');
    quote.append('”');
    unwrap(quote);
  }
  for (const code of all(root, '[class*="highlight-source-"] > pre')) {
    const language = /highlight-source-([\w+-]+)/.exec(code.parentElement?.className ?? '')?.[1];
    if (!code.querySelector('code')) wrapContent(code, 'code');
    code.firstElementChild?.setAttribute('class', `language-${language}`);
  }
  // The innermost comes first, so a wrapper sees what its content became.
  for (const element of all(root, LAYOUT).reverse()) {
    // A block in a cell keeps an id, which a link may lead to.
    if (element.id && element.closest('td, th')) continue;
    if (element.querySelector(BLOCKS) || !element.textContent?.trim() && !element.querySelector('img, video, audio, iframe, svg')) {
      unwrap(element);
      continue;
    }
    const paragraph = element.ownerDocument.createElement('p');
    paragraph.append(...element.childNodes);
    element.replaceWith(paragraph);
  }
  // Word has elements of its own, such as <o:p>, and so do web pages.
  all(root, '*').reverse().filter(element => /[:-]/.test(element.tagName) || element.matches(BARE)).forEach(unwrap);
  for (const element of all(root, '*')) {
    const name = element.tagName.toLowerCase();
    const kept = [...KEPT['*'], ...(KEPT[name] ?? [])];
    for (const attribute of Array.from(element.attributes)) {
      if (kept.includes(attribute.name) && !(attribute.name === 'lang' && office)) continue;
      if (attribute.name === 'dir' && attribute.value === 'rtl') continue;
      if (attribute.name === 'style' && /^t[dh]$/.test(name)) continue;
      if (attribute.name === 'id' && name === 'div') continue;
      const language = attribute.name === 'class' && /^(code|pre)$/.test(name) ? /(?:^|\s)(?:lang|language)-(\S+)/.exec(attribute.value)?.[1] : undefined;
      if (language) {
        attribute.value = `language-${language}`;
        continue;
      }
      element.removeAttribute(attribute.name);
    }
  }
  all(root, 'span').reverse().forEach(span => { if (!span.attributes.length) unwrap(span); });
  // A break beside a block is the space between two blocks.
  for (const rest of all(root, 'br')) {
    if (rest.previousElementSibling?.matches(BLOCKS) || rest.nextElementSibling?.matches(BLOCKS)) rest.remove();
  }
  // The editor takes these as one line, and refuses a paste that brings more.
  all(root, 'caption br, figcaption br, dt br').forEach(rest => rest.replaceWith(' '));
  for (const paragraph of all(root, 'p')) if (!paragraph.textContent?.trim() && !paragraph.querySelector('img, video, audio, iframe, svg, input')) paragraph.remove();
  all(root, 'a').forEach(link => { if (!link.textContent?.trim() && !link.querySelector('img')) link.remove(); });
  const texts = root.ownerDocument.createTreeWalker(root, 4);
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    if (!text.parentElement?.closest('pre')) text.data = text.data.replace(/[ \t\r\n]+/g, ' ');
  }
  return losses;
}

/** What a report of the importer means to somebody who pastes. */
function lossText({ code, message, foreignType }: { code: string; message: string; foreignType?: string }): PasteLoss | null {
  if (code === 'import-whitespace-normalized') return null;
  if (code === 'import-element-dropped' && foreignType) return `${foreignType} has no form in Carve and is left out`;
  if (/field rowspan/.test(message)) return 'a cell merged over rows and columns keeps only its columns';
  if (/field dir /.test(message)) return 'the text direction is left out';
  if (/a ruby node/.test(message)) return 'the reading of a ruby annotation stands in brackets';
  return message;
}

/** Carve source for cleaned HTML, and what of it was left out. */
export function importPaste(root: HTMLElement): { source: string; losses: PasteLoss[] } {
  const { source, diagnostics } = carve.importDocument(root.innerHTML, { from: 'html', rawHtml: false, listTable: true });
  const losses = diagnostics.map(lossText).filter((loss: PasteLoss | null): loss is PasteLoss => loss !== null);
  return { source, losses: [...new Set(losses)] };
}

/** The pasted document as a slice, or null when there is nothing in it for the importer. */
function pastedSlice(dom: Node, schema: Schema, report: (losses: PasteLoss[]) => void): Slice | null {
  const root = (dom.ownerDocument as Document).implementation.createHTMLDocument('').createElement('div');
  root.innerHTML = Array.from(dom.childNodes).map(node => (node as Element).outerHTML ?? (node.nodeType === 3 ? escapeText((node as Text).data) : '')).join('');
  const opened = cleanPaste(root);
  const { source, losses } = importPaste(root);
  losses.unshift(...new Set(opened));
  report(losses);
  if (!source.trim()) return losses.length ? Slice.empty : null;
  const content = openEmptyCells(carveToProseMirror(source, { engine: carve }) as JSONContent).content ?? [];
  // The importer trims a line, but words copied with a space beside them bring it along.
  const [only] = content;
  if (content.length === 1 && only.type === 'paragraph' && !root.querySelector(BLOCKS)) {
    const text = root.textContent ?? '';
    if (/^\s/.test(text)) only.content?.unshift({ type: 'text', text: ' ' });
    if (/\s$/.test(text)) only.content?.push({ type: 'text', text: ' ' });
  }
  return new Slice(Fragment.from(content.map(node => schema.nodeFromJSON(node))), 0, 0);
}

const escapeText = (text: string): string => text.replace(/[&<>]/g, character => `&#${character.charCodeAt(0)};`);

/** Reads what is pasted or dropped from another program through the importer. */
export const PasteImport = Extension.create<{ onPaste: (losses: PasteLoss[]) => void }>({
  name: 'pasteImport',
  // Behind the kit's own parser, which asks the next one and adapts its slice to a figure.
  priority: 1,
  addOptions: () => ({ onPaste: () => {} }),
  addProseMirrorPlugins() {
    const { schema } = this.editor;
    const { onPaste } = this.options;
    const fallback = SchemaParser.fromSchema(schema);
    let imported = false;
    const parser = {
      parseSlice(dom: Node, options?: ParseOptions): Slice {
        imported = !options?.preserveWhitespace;
        // Plain text and a copy from a ProseMirror editor keep their whitespace; both are read as they are.
        if (options?.preserveWhitespace) {
          onPaste([]);
          return fallback.parseSlice(dom, options);
        }
        return pastedSlice(dom, schema, onPaste) ?? fallback.parseSlice(dom, options);
      },
    };
    // ProseMirror opens the first and the last block of a paste, to join them with the text around it. That is right
    // for a paragraph. A list would lose its first item to that text, and a list table would stop being one.
    const joins = (node: ProseMirrorNode | null, view: EditorView): boolean => {
      if (!node || node.isTextblock && !node.type.spec.code) return true;
      const { $from } = view.state.selection;
      const inside = (test: (type: string) => boolean): boolean => Array.from({ length: $from.depth }, (_, depth) => $from.node(depth + 1).type.name).some(test);
      return /List$/.test(node.type.name) ? inside(name => /[iI]tem$/.test(name)) : node.type.spec.tableRole === 'table';
    };
    return [new Plugin({
      props: {
        clipboardParser: parser as unknown as SchemaParser,
        transformPasted(slice, view) {
          if (!imported) return slice;
          imported = false;
          const { content, openStart, openEnd } = slice;
          return new Slice(content, joins(content.firstChild, view) ? openStart : 0, joins(content.lastChild, view) ? openEnd : 0);
        },
      },
    })];
  },
});
