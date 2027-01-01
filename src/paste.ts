/**
 * Content pasted or dropped from another program.
 *
 * Its HTML is reduced to what it says, without the styles, classes and wrappers of the program, and read by the
 * engine's importer, which knows more of Carve than the editor's own HTML rules. A copy from this editor, or from
 * another ProseMirror one, does not come here.
 */
import { type Editor, Extension, type JSONContent } from '@tiptap/core';
import { DOMParser as SchemaParser, Fragment, type Node as ProseMirrorNode, type ParseOptions, type ResolvedPos, type Schema, Slice } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { Plugin, Selection, TextSelection } from '@tiptap/pm/state';
import { isInTable } from '@tiptap/pm/tables';
import type { EditorView } from '@tiptap/pm/view';
import * as carve from '@markup-carve/carve';
import { carveToProseMirror } from '@markup-carve/carve-grammars/tiptap';
import { isListTable, openEmptyCells } from './list-table';

/** Something in the pasted HTML that has no place in the document. */
export type PasteLoss = string;

/** What the place of a paste says about it. */
interface PasteContext {
  /** The labels of the footnotes in the document. */
  labels: ReadonlySet<string>;
  /** Whether the paste goes into a table, where its rows are no table of their own. */
  inTable: boolean;
}
const NOWHERE: PasteContext = { labels: new Set(), inTable: false };

const BLOCKS = 'p, div, ul, ol, dl, pre, blockquote, table, h1, h2, h3, h4, h5, h6, hr, figure, details';
/** Wrappers that only lay out a page. */
const LAYOUT = 'div, section, article, main, header, footer, nav, aside, address, center, hgroup, form, fieldset';
/** Elements with no Carve counterpart whose text is all that counts. */
const BARE = 'font, big, small, tt, var, samp, cite, time, label, bdi';
/** Content that is no text. */
const MEDIA = 'img, video, audio, iframe, svg, canvas, object, embed';
const CONTAINERS = `${BLOCKS}, ${LAYOUT}, li, dt, dd, summary, figcaption, caption, thead, tbody, tfoot, tr, td, th`;
const HEADINGS = 'h1, h2, h3, h4, h5, h6';
const BACKLINK = 'a[role="doc-backlink"], a[data-footnote-backref], a.footnote-backref, a.footnote-back';
const KEPT: Record<string, readonly string[]> = {
  '*': ['id', 'lang', 'title'],
  a: ['href'], col: ['style'], img: ['src', 'alt', 'width', 'height'], ol: ['start', 'type', 'reversed'], li: ['value'], input: ['type', 'checked'],
  td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'], video: ['src'], audio: ['src'], iframe: ['src'],
};

function unwrap(element: Element): void {
  element.replaceWith(...element.childNodes);
}

/** Put a run of inline siblings into a new element. Spaces at its edges stay outside. */
function wrapRun(run: ChildNode[], name: string): void {
  if (!run.some(node => node.textContent?.trim() || node.nodeType === 1 && (node as Element).matches(MEDIA))) return;
  const wrapper = (run[0].ownerDocument as Document).createElement(name);
  run[0].before(wrapper);
  wrapper.append(...run);
  const { firstChild, lastChild } = wrapper;
  if (firstChild?.nodeType === 3) {
    const { data } = firstChild as Text;
    (firstChild as Text).data = data.trimStart();
    wrapper.before(data.slice(0, data.length - data.trimStart().length));
  }
  if (lastChild?.nodeType === 3) {
    const { data } = lastChild as Text;
    (lastChild as Text).data = data.trimEnd();
    wrapper.after(data.slice(data.trimEnd().length));
  }
}

/** Mark the text in `element`, block by block, except in what `except` accepts. */
function markText(element: Element, name: string, except: (inner: Element) => boolean): void {
  let run: ChildNode[] = [];
  const end = (): void => {
    if (run.length) wrapRun(run, name);
    run = [];
  };
  for (const node of Array.from(element.childNodes)) {
    const inner = node.nodeType === 1 ? node as Element : null;
    if (!inner || !except(inner) && !inner.matches(CONTAINERS) && !all(inner, '*').some(deep => except(deep) || deep.matches(CONTAINERS))) {
      run.push(node);
      continue;
    }
    end();
    if (!except(inner)) markText(inner, name, except);
  }
  end();
}

/** Take an element away and leave its id, which a link may lead to, to `heir`. */
function unwrapInto(heir: Element, element: Element): void {
  if (element.id && !heir.id) heir.id = element.id;
  unwrap(element);
}

const all = (root: ParentNode, selector: string): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(selector));

/** The id that a link leads to. */
function fragmentOf(link: Element): string {
  const [, target = ''] = /#(.*)$/.exec(link.getAttribute('href') ?? '') ?? [];
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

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
    // The look of a heading belongs to the heading.
    if (!element.textContent?.trim() || element.matches(`${HEADINGS}, pre, code`)) continue;
    const line = `${styleOf(element, 'text-decoration')} ${styleOf(element, 'text-decoration-line')}`;
    const align = element.matches('span, font, a') ? styleOf(element, 'vertical-align') : '';
    const marks: Array<[string, boolean, string, RegExp?]> = [
      ['strong', /^(bold|bolder|[6-9]00)$/.test(weight), `b, strong, th, ${HEADINGS}`, /font-weight\s*:\s*(normal|[1-5]00)/i],
      ['em', /^(italic|oblique)/.test(styleOf(element, 'font-style')), 'i, em', /font-style\s*:\s*normal/i],
      ['u', line.includes('underline'), 'a, u, ins'],
      ['s', line.includes('line-through'), 's, strike, del'],
      ['sup', align === 'super', 'sup'], ['sub', align === 'sub', 'sub'],
    ];
    for (const [name, wanted, marked, reset] of marks) {
      if (wanted && !element.closest(marked)) markText(element, name, inner => inner.matches(`${marked}, pre, input, li[role="checkbox"] > img:first-child`) || !!reset?.test(inner.getAttribute('style') ?? ''));
    }
  }
}

/** Chromium copies text whose element it leaves out as a span with this style. Code is then known by its font alone. */
function readSoleCode(root: HTMLElement): void {
  const [span] = root.children;
  if (root.children.length !== 1 || span.tagName !== 'SPAN' || span.children.length || root.textContent !== span.textContent) return;
  if (!/display:\s*inline\s*!important/i.test(span.getAttribute('style') ?? '')) return;
  if (!/monospace|consolas|courier|menlo|monaco/.test(styleOf(span, 'font-family'))) return;
  const code = span.ownerDocument.createElement('code');
  code.append(...span.childNodes);
  span.replaceWith(code);
}

/** The number that a list marker of letters stands for, as `i.` is both the first and the ninth. Word counts z, aa, bb. */
const alphaValue = (letters: string): number =>
  (/^(.)\1*$/i.test(letters) ? (letters.length - 1) * 26 + letters.toLowerCase().charCodeAt(0) - 96 : NaN);
function romanValue(letters: string): number {
  if (!/^(?=.)m*(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/i.test(letters)) return NaN;
  const values = [...letters.toLowerCase()].map(letter => ({ i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 })[letter] ?? 0);
  return values.reduce((sum, value, index) => sum + (value < (values[index + 1] ?? 0) ? -value : value), 0);
}

interface WordItem { paragraph: HTMLElement; level: number; id: string; digits?: string; letters?: string }

function readWordItem(paragraph: HTMLElement): WordItem {
  const style = paragraph.getAttribute('style') ?? '';
  const label = all(paragraph, 'span').find(span => /mso-list:\s*ignore/i.test(span.getAttribute('style') ?? ''));
  // The last part of a marker such as 1.2. counts the item.
  const [, digits, letters] = /(?:(\d+)[.)]?|(?:^|\W)([a-z]+)[.)])$/i.exec(label?.textContent?.trim() ?? '') ?? [];
  label?.remove();
  return { paragraph, level: Number(/level(\d+)/i.exec(style)?.[1] ?? 1), id: style.match(/l\d+(?=\s+level)|lfo\d+/gi)?.join() ?? '', digits, letters };
}

/** Whether the letters of a list that starts at `items[index]` are Roman numerals. The next item tells. */
function countsRoman(items: WordItem[], index: number): boolean {
  const { id, level, letters = '' } = items[index];
  const next = items.slice(index + 1).find(item => item.id !== id || item.level <= level);
  if (next?.id === id && next.level === level && next.letters) {
    if (romanValue(next.letters) === romanValue(letters) + 1) return true;
    if (alphaValue(next.letters) === alphaValue(letters) + 1) return false;
  }
  return !Number.isNaN(romanValue(letters)) && (letters.length > 1 || /^i$/i.test(letters));
}

/** Word writes a list as paragraphs that start with their marker. */
function readWordLists(root: HTMLElement): void {
  const items = all(root, 'p').filter(element => /mso-list:\s*l\d+\s+level\d+/i.test(element.getAttribute('style') ?? '')).map(readWordItem);
  let previous: Element | null = null;
  let open: Array<{ level: number; list: HTMLElement; id: string; roman: boolean; next: number | null }> = [];
  for (const [index, { paragraph, level, id, digits, letters }] of items.entries()) {
    const valueOf = (roman: boolean): number | null =>
      (digits !== undefined ? Number(digits) : letters === undefined ? null : roman ? romanValue(letters) : alphaValue(letters));
    if (previous === null || paragraph.previousElementSibling !== previous) open = [];
    while (open.length && open[open.length - 1].level > level) open.pop();
    let top: (typeof open)[number] | undefined = open[open.length - 1];
    if (top?.level === level && (top.id !== id || !Object.is(valueOf(top.roman), top.next))) {
      open.pop();
      top = open[open.length - 1];
    }
    if (!top || top.level < level) {
      const roman = letters !== undefined && countsRoman(items, index);
      const start = valueOf(roman);
      const list = paragraph.ownerDocument.createElement(start === null ? 'ul' : 'ol');
      if (start !== null && start !== 1 && !Number.isNaN(start)) list.setAttribute('start', String(start));
      if (letters !== undefined) {
        const type = roman ? 'i' : 'a';
        list.setAttribute('type', letters === letters.toLowerCase() ? type : type.toUpperCase());
      }
      if (top) (top.list.lastElementChild ?? top.list).append(list);
      else {
        paragraph.before(list);
        previous = list;
      }
      top = { level, list, id, roman, next: null };
      open.push(top);
    }
    const value = valueOf(top.roman);
    top.next = value === null ? null : value + 1;
    const item = paragraph.ownerDocument.createElement('li');
    item.append(...paragraph.childNodes);
    paragraph.remove();
    top.list.append(item);
  }
}

/** Take the content of an item out of its paragraph, if that is all the item holds beside further lists. */
function unwrapItem(item: Element): void {
  const others = Array.from(item.children).filter(child => !child.matches('ul, ol'));
  if (others.length === 1 && others[0].matches('p')) unwrapInto(item, others[0]);
}

function readLists(root: HTMLElement, office: boolean): void {
  readWordLists(root);
  // Google Docs puts a nested list beside its item instead of into it.
  for (const list of all(root, 'ul > ul, ul > ol, ol > ul, ol > ol')) if (list.previousElementSibling?.matches('li')) list.previousElementSibling.append(list);
  for (const item of all(root, 'li')) {
    const checkbox = item.getAttribute('role') === 'checkbox';
    // Google Docs draws the box as an image before the text.
    const first = Array.from(item.childNodes).find(node => node.nodeType === 1 || node.textContent?.trim());
    if (checkbox && first?.nodeName === 'IMG') first.remove();
    // Every item of an office list holds a paragraph, which says nothing about its spacing.
    if (office || checkbox || item.querySelector('p[role="presentation"]')) unwrapItem(item);
    if (!checkbox) continue;
    const box = item.ownerDocument.createElement('input');
    box.type = 'checkbox';
    if (item.getAttribute('aria-checked') === 'true') box.setAttribute('checked', '');
    item.prepend(box);
  }
}

/** Every line of code ends with a line feed, whatever the page ends it with. */
function readCode(root: HTMLElement): void {
  // Highlighters also draw each line as a span.
  const isLine = (node: Node): boolean => /^(DIV|P)$/.test(node.nodeName) || node.nodeName === 'SPAN' && styleOf(node as Element, 'display') === 'block';
  for (const code of all(root, 'pre')) {
    const lines = all(code, '*').filter(isLine).reverse();
    // The source of the page may have a line feed between two lines. A <br> there, or a line of its own, is a blank line.
    const ended = new Set(lines.filter(({ nextSibling }) => nextSibling?.textContent?.startsWith('\n') && !isLine(nextSibling)));
    all(code, 'br').forEach(rest => rest.replaceWith('\n'));
    for (const line of lines) {
      const before = line.previousSibling;
      if (before?.textContent && !isLine(before) && !before.textContent.endsWith('\n')) line.before('\n');
      if (line.nextSibling && !ended.has(line) && !line.textContent?.endsWith('\n')) line.append('\n');
      unwrap(line);
    }
  }
}

/** What a page calls the controls of a code block, in their text, label or class. */
const CODE_CONTROL = /copy(?!right)|copied|clipboard|\b(?:expand|collapse|wrap)\b/i;
const namesControl = (button: Element): boolean =>
  CODE_CONTROL.test([button.textContent, ...['aria-label', 'title', 'class'].map(name => button.getAttribute(name))].join(' '));

/** Whether a button is a control of a code block, such as the one to copy it, and no part of a text. In doubt it is text. */
function servesCode(button: Element): boolean {
  if (button.closest('pre')) return true;
  const blank = (node: ChildNode): boolean => node.nodeType !== 1 && !node.textContent?.trim();
  const onlyButtons = (node: ChildNode): boolean => node.nodeName === 'BUTTON'
    || node.nodeType === 1 && !!(node as Element).querySelector('button') && Array.from(node.childNodes).every(inner => blank(inner) || onlyButtons(inner));
  // The largest part that holds the button and no code.
  let part = button;
  while (part.parentElement && !part.parentElement.querySelector('pre')) part = part.parentElement;
  if (!part.parentElement || !onlyButtons(part)) return false;
  const group: Element[] = [part];
  const beside = (side: 'previousSibling' | 'nextSibling'): ChildNode | null => {
    let node = part[side];
    for (; node && (blank(node) || onlyButtons(node)); node = node[side]) if (node.nodeType === 1) group.push(node as Element);
    return node;
  };
  const around = [beside('previousSibling'), beside('nextSibling')];
  // One known control tells what the buttons in a row with it are.
  if (!group.some(member => [member, ...all(member, 'button')].some(namesControl))) return false;
  const isBlock = (node: ChildNode | null): boolean => node === null || node.nodeType === 1 && (node as Element).matches(CONTAINERS);
  return around.every(isBlock) && around.some(node => node?.nodeType === 1 && ((node as Element).matches('pre') || !!(node as Element).querySelector('pre')));
}

/** A spreadsheet has no header cells, so the first of several copied rows is the header row. */
function readSheetHeads(root: HTMLElement): void {
  for (const table of all(root, 'table')) {
    const [head, ...rows] = all(table, 'tr');
    const cells = head ? all(head, 'td') : [];
    if (!rows.length || table.querySelector('th, table') || !head.textContent?.trim() || cells.some(cell => Number(cell.getAttribute('rowspan')) > 1)) continue;
    for (const cell of cells) {
      const header = cell.ownerDocument.createElement('th');
      for (const { name, value } of cell.attributes) header.setAttribute(name, value);
      header.append(...cell.childNodes);
      cell.replaceWith(header);
    }
  }
}

/** Office programs write a vertical alignment into every cell, so `suite` leaves it out. */
function readTables(root: HTMLElement, suite: boolean): void {
  for (const cell of all(root, 'td, th')) {
    const align = (element: Element): string => styleOf(element, 'text-align') || (element.getAttribute('align') ?? '').toLowerCase();
    const inner = Array.from(cell.children).map(align);
    const own = inner.length && inner.every(value => value !== '' && value === inner[0]) ? inner[0] : align(cell);
    const vertical = suite ? '' : styleOf(cell, 'vertical-align') || (cell.getAttribute('valign') ?? '').toLowerCase();
    cell.removeAttribute('style');
    const kept = [
      ...(/^(left|center|right)$/.test(own) ? [`text-align:${own}`] : []),
      ...(/^(top|middle|bottom)$/.test(vertical) ? [`vertical-align:${vertical}`] : []),
    ];
    if (kept.length) cell.setAttribute('style', kept.join(';'));
    if (cell.children.length === 1 && cell.children[0].matches('p') && cell.textContent?.trim() === cell.children[0].textContent?.trim()) unwrapInto(cell, cell.children[0]);
  }
  for (const table of all(root, 'table')) readWidths(table, suite);
}

/** The importer writes the widths of at most 1000 columns. */
const MAX_COLUMNS = 1000;

/** The number of columns that the cells of a table take up, up to the limit. */
function countColumns(table: HTMLElement): number {
  let count = 0;
  let part: Element | null = null;
  // How many more rows each column is taken by a cell from above.
  let taken: number[] = [];
  for (const row of all(table, 'tr').filter(inner => inner.closest('table') === table)) {
    // A cell ends with its part of the table.
    if (row.parentElement !== part) taken = [];
    part = row.parentElement;
    let at = 0;
    for (const cell of Array.from(row.children).filter(inner => inner.matches('td, th'))) {
      const [columns, rows] = ['colspan', 'rowspan'].map(name => Number.parseInt(cell.getAttribute(name) ?? '', 10));
      while (taken[at] > 0) at++;
      // No rows are all that follow.
      for (const end = Math.min(at + (columns > 0 ? columns : 1), MAX_COLUMNS); at < end; at++) taken[at] = rows === 0 ? Infinity : rows || 1;
      if (at >= MAX_COLUMNS) return MAX_COLUMNS;
    }
    count = Math.max(count, taken.length);
    taken = taken.map(rows => rows - 1);
  }
  return count;
}

/**
 * Keep the column widths that are a share of the table. Chromium copies a percentage as the pixels it came to, mostly
 * with a fraction, which tells it from a width that the page or an office program gives in pixels.
 */
function readWidths(table: HTMLElement, suite: boolean): void {
  const groups = all(table, 'colgroup').filter(group => group.closest('table') === table);
  if (!groups.length) return;
  const count = countColumns(table);
  const widths: string[] = [];
  // A group without columns stands for as many as it spans.
  for (const column of groups.flatMap(group => (group.children.length ? Array.from(group.children) : [group]))) {
    const width = styleOf(column, 'width') || (column.getAttribute('width') ?? '').trim();
    const span = Number.parseInt(column.getAttribute('span') ?? '', 10);
    for (const end = Math.min(widths.length + (span > 0 ? span : 1), count); widths.length < end;) widths.push(width);
  }
  const pixels = widths.map(width => Number(/^(\d+(?:\.\d+)?)px$/.exec(width)?.[1] ?? NaN));
  let shares = widths.map(width => Number(/^(\d+(?:\.\d+)?)%$/.exec(width)?.[1] ?? NaN));
  if (!suite && shares.every(Number.isNaN) && pixels.some(width => width % 1 > 0)) {
    const whole = Number(/^(\d+(?:\.\d+)?)px$/.exec(styleOf(table, 'width'))?.[1] ?? NaN);
    // The width of the table also holds the gaps between its cells, so with a column left out a share is not exact.
    const complete = widths.length === count && !pixels.some(Number.isNaN);
    const sum = complete ? pixels.reduce((total, width) => total + width, 0) : whole;
    let left = 100;
    shares = pixels.map(width => {
      const share = Math.min(complete ? Math.round(width / sum * 1000) / 10 : Math.round(width / sum * 100), left);
      if (share) left = Math.round((left - share) * 10) / 10;
      return share;
    });
  }
  const kept = shares.map(share => share > 0 && share <= 100);
  const [first, ...others] = groups;
  (kept.includes(true) ? others : groups).forEach(group => group.remove());
  first.replaceChildren(...kept.map((keep, index) => {
    const column = table.ownerDocument.createElement('col');
    if (keep) column.setAttribute('style', `width: ${shares[index]}%`);
    return column;
  }));
}

interface PastedNotes { section: HTMLElement; notes: Array<{ item: HTMLElement; id: string; references: HTMLElement[] }> }

/**
 * The footnotes that the paste brings together with a reference. A browser writes the address of the page into the link
 * between them, so they belong together by its fragment. `taken` holds the labels that the document has.
 */
function findNotes(root: HTMLElement, taken: ReadonlySet<string>): PastedNotes[] {
  const sections = all(root, 'section[role="doc-endnotes"], section.footnotes');
  const references = sections.length ? all(root, 'a[role="doc-noteref"], a[data-footnote-ref], a.footnote-ref, sup.footnote-ref > a') : [];
  const byFragment = new Map<string, HTMLElement[]>();
  for (const link of references) {
    // Code holds text only.
    if (link.closest('pre')) continue;
    const links = byFragment.get(fragmentOf(link)) ?? [];
    links.push(link);
    byFragment.set(fragmentOf(link), links);
  }
  const labels = new Set(taken);
  return sections.map(section => ({
    section,
    notes: all(section, 'ol > li[id]').filter(item => item.parentElement?.parentElement === section).map(item => {
      // What the importer takes as the label.
      const label = item.id.replace(/^(user-content-fn-|fn-|fn)/, '') || 'note';
      let unique = label;
      for (let count = 2; labels.has(unique); count++) unique = `${label}-${count}`;
      labels.add(unique);
      return { item, id: `fn-${unique}`, references: byFragment.get(item.id) ?? [] };
    }),
  })).filter(({ notes }) => notes.some(note => note.references.length));
}

function removeBacklink(link: Element): void {
  const before = link.previousSibling;
  link.remove();
  if (before?.nodeType === 3) (before as Text).data = (before as Text).data.trimEnd();
}

/** Writes the footnotes in the form that the importer reads. */
function linkNotes(found: PastedNotes[]): void {
  for (const { section, notes } of found) {
    section.setAttribute('role', 'doc-endnotes');
    for (const { item, id, references } of notes) {
      item.id = id;
      for (const link of references) {
        link.setAttribute('href', `#${id}`);
        link.setAttribute('role', 'doc-noteref');
      }
    }
  }
}

/** Pages are full of ids. Only the one that a link in the paste leads to says something. */
function dropIds(root: HTMLElement, html: () => string[]): void {
  // The icon that a heading has as a link to itself is no text.
  const links = all(root, 'a[href^="#"]').filter(link => link.textContent?.trim() || link.querySelector(MEDIA));
  const targets = new Set(links.map(fragmentOf));
  // An id the document has already stays with it, or the links there would lead into the paste.
  // Before and after the paste replaced the selection: an id that is only there after comes from the pasted text.
  const [had, ...has] = targets.size ? html().map(text => new Set(all(new DOMParser().parseFromString(text, 'text/html'), '[id]').map(({ id }) => id))) : [];
  had?.forEach(id => { if (has.every(ids => ids.has(id))) targets.delete(id); });
  // A link leads to the first element with its id. A wrapper in a cell keeps its id in any case.
  for (const element of all(root, '[id]')) if (!targets.delete(element.id) && !element.matches('td div, th div')) element.removeAttribute('id');
}

/** Reduce the HTML of another program to what it says, in the elements that the importer reads. Returns what that changes. */
export function cleanPaste(root: HTMLElement, html: () => string[] = () => [], context: PasteContext = NOWHERE): PasteLoss[] {
  const losses: PasteLoss[] = [];
  const office = /\bmso-|urn:schemas-microsoft-com|content="LibreOffice/i.test(root.innerHTML);
  const sheet = /<google-sheets-html-origin|content="?(?:Excel\.Sheet|Microsoft Excel)/i.test(root.innerHTML)
    || /content="LibreOffice/i.test(root.innerHTML) && !root.querySelector('td > p') && Array.from(root.children).every(element => element.matches('table, title, meta, style'));
  const suite = office || /\bid="docs-internal-guid|<google-sheets-html-origin/i.test(root.innerHTML);
  const comments = root.ownerDocument.createTreeWalker(root, 128);
  const found: Node[] = [];
  while (comments.nextNode()) found.push(comments.currentNode);
  found.forEach(node => node.parentNode?.removeChild(node));
  all(root, 'style, script, meta, link, title, base, noscript, template, br.Apple-interchange-newline, a[href^="#"] svg, svg[aria-hidden="true"]').forEach(element => element.remove());
  const footnotes = findNotes(root, context.labels);
  // The links back to a reference are no text of the note.
  for (const { section } of footnotes) all(section, BACKLINK).forEach(removeBacklink);
  dropIds(root, html);
  const controls = all(root, 'button').filter(servesCode);
  controls.forEach(button => button.remove());
  all(root, 'button').forEach(unwrap);
  if (sheet && !context.inTable) readSheetHeads(root);
  readCode(root);
  readSoleCode(root);
  readStyles(root);
  readLists(root, office);
  readTables(root, suite);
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
    if (!code.querySelector('code')) {
      const inner = code.ownerDocument.createElement('code');
      inner.append(...code.childNodes);
      code.append(inner);
    }
    code.firstElementChild?.setAttribute('class', `language-${language}`);
  }
  // The innermost comes first, so a wrapper sees what its content became.
  for (const element of all(root, LAYOUT).reverse()) {
    // A block in a cell keeps an id, which a link may lead to.
    if (element.id && element.closest('td, th')) continue;
    if (footnotes.some(({ section }) => section === element)) continue;
    if (element.querySelector(BLOCKS) || !element.textContent?.trim() && !element.querySelector(MEDIA)) {
      const heir = element.id && Array.from(element.children).find(child => !child.id && child.matches(BLOCKS) && (child.textContent?.trim() || child.querySelector(MEDIA)));
      unwrapInto(heir || element, element);
      continue;
    }
    const paragraph = element.ownerDocument.createElement('p');
    if (element.id) paragraph.id = element.id;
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
      const language = attribute.name === 'class' && /^(code|pre)$/.test(name) ? /(?:^|\s)(?:lang|language)-(\S+)/.exec(attribute.value)?.[1] : undefined;
      if (language) {
        attribute.value = `language-${language}`;
        continue;
      }
      element.removeAttribute(attribute.name);
    }
  }
  linkNotes(footnotes);
  all(root, 'span').reverse().forEach(span => { if (!span.attributes.length) unwrap(span); });
  // A break beside a block is the space between two blocks.
  const beside = (rest: Element, side: 'previousSibling' | 'nextSibling'): boolean => {
    let node = rest[side];
    while (node && (node.nodeName === 'BR' || node.nodeType === 3 && !node.textContent?.trim())) node = node[side];
    return node?.nodeType === 1 && (node as Element).matches(BLOCKS);
  };
  for (const rest of all(root, 'br')) if (beside(rest, 'previousSibling') || beside(rest, 'nextSibling')) rest.remove();
  // The editor takes these as one line, and refuses a paste that brings more.
  all(root, 'caption br, figcaption br, dt br').forEach(rest => rest.replaceWith(' '));
  for (const paragraph of all(root, 'p')) if (!paragraph.textContent?.trim() && !paragraph.querySelector(`${MEDIA}, input`)) paragraph.remove();
  for (const link of all(root, 'a')) {
    if (link.textContent?.trim() || link.querySelector(MEDIA)) continue;
    let heir: Node | null = link.parentElement;
    if (heir === root) {
      heir = link.nextSibling;
      while (heir && !heir.textContent?.trim() && heir.nodeType !== 1) heir = heir.nextSibling;
    }
    if (link.id && heir?.nodeType === 1 && !(heir as Element).id) (heir as Element).id = link.id;
    link.remove();
  }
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
  if (/field columns /.test(message)) return 'the column widths are left out, as a column in front has none';
  if (/column width of a list table/.test(message)) return 'the column widths of a table with blocks in its cells are left out';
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
function pastedSlice(dom: Node, schema: Schema, report: (losses: PasteLoss[]) => void, html: () => string[], context: PasteContext): Slice | null {
  const root = (dom.ownerDocument as Document).implementation.createHTMLDocument('').createElement('div');
  // Rows and cells copied without their table come in one that ProseMirror made.
  const table = dom.nodeType === 1 ? (dom as Element).closest('table') : null;
  root.innerHTML = table?.outerHTML ?? Array.from(dom.childNodes).map(node => (node as Element).outerHTML ?? (node.nodeType === 3 ? escapeText((node as Text).data) : '')).join('');
  const opened = cleanPaste(root, html, context);
  const { source, losses } = importPaste(root);
  losses.unshift(...new Set(opened));
  report(losses);
  if (!source.trim()) return losses.length ? Slice.empty : null;
  const content = openEmptyCells(carveToProseMirror(source, { engine: carve }) as JSONContent).content ?? [];
  // The importer trims a line, but words copied with a space beside them bring it along.
  const [only] = content;
  if (content.length === 1 && only.type === 'paragraph' && !root.querySelector(BLOCKS)) {
    const text = root.textContent ?? '';
    if (/^[ \t\r\n]/.test(text)) only.content?.unshift({ type: 'text', text: ' ' });
    if (/[ \t\r\n]$/.test(text)) only.content?.push({ type: 'text', text: ' ' });
  }
  return new Slice(Fragment.from(content.map(node => schema.nodeFromJSON(node))), 0, 0);
}

const escapeText = (text: string): string => text.replace(/[&<>]/g, character => `&#${character.charCodeAt(0)};`);

/** What the parser did with the current paste, for the handler that decides about it. */
interface PasteState {
  parsed: boolean;
  rejected: boolean;
  dropping: boolean;
  /** Whether the next change of the document is the paste. */
  pending: boolean;
  losses: PasteLoss[];
  /** Footnotes of the paste. They go to the end of the document, as they would part the text at the caret. */
  notes: ProseMirrorNode[];
}
interface PasteOptions {
  onPaste: (losses: PasteLoss[]) => void;
  /** A document as HTML, for the ids it has. */
  html: (doc: ProseMirrorNode) => string;
}

const stateOf = (editor: Editor): PasteState => (editor.storage as unknown as { pasteImport: PasteState }).pasteImport;

/** Whether the item at `depth` is a cell of a list table, whose rows are items too. */
const isCell = ($pos: ResolvedPos, depth: number): boolean => depth > 4 && isListTable($pos.node(depth - 4).attrs.carve);

function inTable($pos: ResolvedPos): boolean {
  for (let depth = $pos.depth; depth > 0; depth--) if ($pos.node(depth).type.spec.tableRole === 'table' || isCell($pos, depth)) return true;
  return false;
}

/** The label of a footnote, or the one that a reference leads to. */
const labelOf = ({ type, attrs }: ProseMirrorNode): unknown => (type.name === 'carveFootnoteRef' ? attrs.key : type.name === 'carveFootnote' ? attrs.carve?.key : null);

/** The labels in `node` of the footnotes, or of the references to them, as `type` says. */
function labelsIn(node: ProseMirrorNode, type: 'carveFootnote' | 'carveFootnoteRef'): Set<unknown> {
  const labels = new Set<unknown>();
  node.descendants(inner => { if (inner.type.name === type) labels.add(labelOf(inner)); });
  return labels;
}

/** Those of the `notes` that a reference in `doc` leads to, also from within another of them. */
function notesFor(doc: ProseMirrorNode, notes: ProseMirrorNode[]): ProseMirrorNode[] {
  const labels = labelsIn(doc, 'carveFootnoteRef');
  const byLabel = new Map(notes.map(note => [labelOf(note), note]));
  // The loop also visits the labels that it adds.
  for (const label of labels) {
    const note = byLabel.get(label);
    if (note) labelsIn(note, 'carveFootnoteRef').forEach(inner => labels.add(inner));
  }
  return notes.filter(note => labels.has(labelOf(note)));
}

/** Forgets the footnotes of a paste. Those that did not get into `doc`, the changed document, are reported. */
function settleNotes(state: PasteState, doc: ProseMirrorNode | null, onPaste: PasteOptions['onPaste']): void {
  const { notes, losses } = state;
  state.notes = [];
  if (!notes.length) return;
  const labels = doc ? labelsIn(doc, 'carveFootnote') : new Set<unknown>();
  const lost = notes.filter(note => !labels.has(labelOf(note)));
  if (lost.length) onPaste([...losses, `${lost.length < notes.length ? 'some of ' : ''}the footnotes are left out`]);
}

/** The labels of the footnotes in `doc`, without those that the paste replaces. */
function noteLabels(doc: ProseMirrorNode, replaced: Selection | null): Set<string> {
  const labels = new Set<string>();
  doc.descendants((node, pos) => {
    if (replaced && pos >= replaced.from && pos + node.nodeSize <= replaced.to) return false;
    const label = labelOf(node);
    if (typeof label === 'string') labels.add(label);
    return true;
  });
  return labels;
}

const PasteParser = Extension.create<PasteOptions>({
  name: 'pasteParser',
  // Behind the kit's own parser, which asks the next one and adapts its slice to a figure.
  priority: 1,
  // Undo would take text that was typed right before the paste along with it.
  dispatchTransaction({ transaction, next }) {
    const state = stateOf(this.editor);
    const { doc } = this.editor.state;
    // Cells pasted into a table come without the `paste` mark.
    const pasted = state.pending && transaction.docChanged;
    if (pasted) state.pending = false;
    next(pasted || transaction.getMeta('paste') ? closeHistory(transaction) : transaction);
    if (pasted) settleNotes(state, this.editor.state.doc === doc ? null : this.editor.state.doc, this.options.onPaste);
  },
  addProseMirrorPlugins() {
    const { editor } = this;
    const { schema } = editor;
    const { html } = this.options;
    const state = stateOf(this.editor);
    const onPaste = (losses: PasteLoss[]): void => {
      state.losses = losses;
      this.options.onPaste(losses);
    };
    const fallback = SchemaParser.fromSchema(schema);
    let target: ResolvedPos | null = null;
    const parser = {
      parseSlice(dom: Node, options?: ParseOptions): Slice {
        state.parsed = state.pending = true;
        target = null;
        state.notes = [];
        // A paste that changes nothing may end without a transaction, and the kit handles some before this file does.
        queueMicrotask(() => {
          state.parsed = state.rejected = state.pending = false;
          settleNotes(state, null, onPaste);
        });
        // Plain text and a copy from a ProseMirror editor keep their whitespace; both are read as they are.
        if (options?.preserveWhitespace) {
          onPaste([]);
          return fallback.parseSlice(dom, options);
        }
        target = options?.context ?? caret();
        const { doc, selection } = editor.state;
        const $target = target;
        const replaces = !state.dropping && !selection.empty && $target.pos === selection.from;
        let losses: PasteLoss[] = [];
        const read = (replaced: Selection | null): Slice | null =>
          pastedSlice(dom, schema, found => { losses = found; }, () => replaces ? [html(doc), html(docWithout(dom, $target))] : [html(doc)], { labels: noteLabels(doc, replaced), inTable: inTable($target) });
        const split = (content: Fragment): ProseMirrorNode[] => {
          const blocks: ProseMirrorNode[] = [];
          state.notes = [];
          content.forEach(node => { (node.type.name === 'carveFootnote' ? state.notes : blocks).push(node); });
          return blocks;
        };
        let slice = read(replaces ? selection : null);
        let blocks = split(slice?.content ?? Fragment.empty);
        // A table alone goes over the cells of the one that the selection ends in, and the rest of the selection stays.
        if (replaces && state.notes.length && isInTable(editor.state) && blocks.length === 1 && blocks[0].type.spec.tableRole === 'table') {
          slice = read(null);
          blocks = split(slice?.content ?? Fragment.empty);
        }
        onPaste(losses);
        state.rejected = slice === Slice.empty;
        if (!slice) return fallback.parseSlice(dom, options);
        return state.notes.length ? new Slice(Fragment.from(blocks), 0, 0) : slice;
      },
    };
    const replacesLines = ($target: ResolvedPos): boolean => {
      const { empty, $from, $to } = this.editor.state.selection;
      return !empty && $target.pos === $from.pos && !$from.parentOffset && $to.parentOffset === $to.parent.content.size;
    };
    const caret = (): ResolvedPos => this.editor.state.selection.$from;
    // ProseMirror opens the first and the last block of a paste, to join them with the text around it. That is right
    // for a paragraph. A list would lose its first item to that text, and a list table would stop being one.
    const joins = (node: ProseMirrorNode | null, $target: ResolvedPos): boolean => {
      // Joined with an empty line, or one that the paste replaces, a paragraph would lose its id.
      if (!node || node.isTextblock && !node.type.spec.code) return !node?.attrs.carve?.attrs?.id || $target.parent.content.size > 0 && !replacesLines($target);
      if (!/List$/.test(node.type.name)) return node.type.spec.tableRole === 'table';
      let depth = $target.depth;
      while (depth > 0 && !/[iI]tem$/.test($target.node(depth).type.name)) depth--;
      return depth > 0 && !isCell($target, depth);
    };
    const openFor = ({ content, openStart, openEnd }: Slice, $target: ResolvedPos): Slice => {
      // Its first item would lose its box to the one it joins, so tasks stand behind it as items.
      if (content.firstChild?.type.name === 'taskList' && joins(content.firstChild, $target)) return new Slice(content, 1, content.childCount === 1 ? 1 : 0);
      return new Slice(content, joins(content.firstChild, $target) ? openStart : 0, joins(content.lastChild, $target) ? openEnd : 0);
    };
    /** The document once the paste replaced the selection, without the ids of the paste: those left are taken. */
    const docWithout = (dom: Node, $target: ResolvedPos): ProseMirrorNode => {
      const copy = ((dom as Element).closest?.('table') ?? dom).cloneNode(true) as Element;
      all(copy, '[id]').forEach(element => element.removeAttribute('id'));
      const slice = pastedSlice(copy, schema, () => {}, () => [], NOWHERE) ?? Slice.empty;
      const tr = editor.state.tr.replaceSelection(openFor(Slice.maxOpen(slice.content), $target));
      // Applied, so that the kit repairs what a cell cannot hold.
      return editor.state.apply(tr.setMeta('paste', true)).doc;
    };
    return [new Plugin({
      appendTransaction(transactions, _, { doc, tr }) {
        if (!state.notes.length || !transactions.some(done => done.docChanged)) return null;
        const present = labelsIn(doc, 'carveFootnote');
        const missing = notesFor(doc, state.notes).filter(note => !present.has(labelOf(note)));
        return missing.length ? tr.insert(doc.content.size, missing) : null;
      },
      props: {
        clipboardParser: parser as unknown as SchemaParser,
        transformPasted(slice) {
          if (!target) return slice;
          const $target = target;
          target = null;
          return openFor(slice, $target);
        },
      },
    })];
  },
});

/** Puts a block into the cell of a list table at `from`. ProseMirror would put it before the cell, as another one. */
function insertInCell(view: EditorView, slice: Slice, from: number, to: number, event: 'paste' | 'drop'): boolean {
  const { tr } = view.state;
  const $from = tr.doc.resolve(from);
  // ProseMirror places several blocks right in a paste, and one open paragraph in both.
  if (event === 'paste' ? slice.openStart || slice.openEnd || slice.content.childCount !== 1 : slice.openStart && slice.content.childCount === 1) return false;
  if (!$from.sameParent(tr.doc.resolve(to)) || !$from.parent.isTextblock || !isCell($from, $from.depth - 1)) return false;
  if (!slice.openStart && $from.parent.content.size && $from.parentOffset === $from.parent.content.size) return false;
  tr.setSelection(TextSelection.create(tr.doc, from, to)).replaceSelection(slice);
  if (event === 'drop') view.focus();
  view.dispatch(tr.setMeta(event === 'paste' ? 'paste' : 'uiEvent', event === 'paste' ? true : event).scrollIntoView());
  return true;
}

/** Puts pasted tasks beside the task with the caret, between its halves, or in place of an empty one. */
function pasteTasks(view: EditorView, slice: Slice): boolean {
  const { selection, tr } = view.state;
  const list = slice.content.firstChild;
  if (!selection.$from.sameParent(selection.$to) || !selection.$from.parent.isTextblock) return false;
  if (!selection.empty) tr.deleteSelection();
  const { $from } = tr.selection;
  const depth = $from.depth - 1;
  // The importer's tasks are open by one level. A closed list was copied whole, and one open further is text out of a task.
  if (slice.openStart !== 1 || slice.content.childCount !== 1 || list?.type.name !== 'taskList' || depth < 1 || $from.node(depth).type.name !== 'taskItem') return false;
  if (isCell($from, depth)) return false;
  const item = $from.node(depth);
  const blank = item.childCount === 1 && !item.content.firstChild?.content.size;
  const start = !$from.parentOffset && !$from.index(depth);
  const end = $from.parentOffset === $from.parent.content.size;
  if (!blank && !start && end && $from.index(depth) !== item.childCount - 1) return false;
  let [from, to] = [$from.before(depth), $from.after(depth)];
  if (!blank && start) to = from;
  else if (!blank && end) from = to;
  else if (!blank) {
    // A task starts with a paragraph.
    if ($from.parent.type.name !== 'paragraph') return false;
    // The first half keeps the id, both the state.
    const task = item.attrs.carve?.task;
    tr.split($from.pos, 2, [{ type: item.type, attrs: { checked: item.attrs.checked, ...(task === undefined ? {} : { carve: { task } }) } }, { type: $from.parent.type }]);
    from = to = tr.mapping.slice(tr.steps.length - 1).map($from.pos, -1) + 2;
  }
  tr.replaceWith(from, to, list.content);
  tr.setSelection(Selection.near(tr.doc.resolve(from + list.content.size), -1));
  view.dispatch(tr.setMeta('paste', true).scrollIntoView());
  return true;
}

/** Reads what is pasted or dropped from another program through the importer. */
export const PasteImport = Extension.create<PasteOptions, PasteState>({
  name: 'pasteImport',
  // Ahead of every other handler, which would replace the selection with nothing.
  priority: 1000,
  addOptions: () => ({ onPaste: () => {}, html: () => '' }),
  addStorage: (): PasteState => ({ parsed: false, rejected: false, dropping: false, pending: false, losses: [], notes: [] }),
  addExtensions() {
    return [PasteParser.configure(this.options)];
  },
  addProseMirrorPlugins() {
    const { onPaste } = this.options;
    const state = stateOf(this.editor);
    const handle = (slice: Slice): boolean => {
      const { parsed, rejected } = state;
      state.parsed = state.rejected = state.dropping = false;
      // Text pasted into code is not parsed.
      if (!parsed) {
        state.notes = [];
        onPaste([]);
      }
      return rejected || parsed && !slice.size;
    };
    return [new Plugin({
      props: {
        handleDOMEvents: {
          // A drop leaves the selection where it is.
          drop: () => { state.dropping = true; },
          paste: () => { state.dropping = false; },
        },
        handlePaste(view, event, slice) {
          const unread = state.parsed && !state.rejected && !slice.size;
          const handled = handle(slice);
          // HTML without any content, such as an icon, can come with a text for it.
          const text = unread ? event.clipboardData?.getData('text/plain') : '';
          if (text?.trim()) return view.pasteText(text, event);
          const { from, to } = view.state.selection;
          return handled || pasteTasks(view, slice) || insertInCell(view, slice, from, to, 'paste');
        },
        handleDrop(view, event, slice, moved) {
          if (handle(slice)) return true;
          const at = moved ? null : view.posAtCoords({ left: event.clientX, top: event.clientY });
          return at !== null && insertInCell(view, slice, at.pos, at.pos, 'drop');
        },
      },
    })];
  },
});
