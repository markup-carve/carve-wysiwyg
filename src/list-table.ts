/**
 * List tables (`::: list-table`): a list with an item per row, each holding a list with an item per cell. An item that
 * is only `<` or `^` joins the cell to its left or above (C2-X-076), so a new row or column inside a merged cell
 * takes the same mark.
 */
import { Extension, type JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { type EditorState, Plugin, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

type Pairs = [string, string][];
interface CarveData { attrs?: { classes?: string[]; keyValues?: Pairs } }

export const isListTable = (carve: CarveData | null | undefined): boolean => carve?.attrs?.classes?.[0] === 'list-table';
const LISTS = ['bulletList', 'orderedList'];

/** `json` with each list table's cells, as the contents of its cell items, passed through `change`. */
function mapCells(json: JSONContent, change: (content: JSONContent[]) => JSONContent[]): JSONContent {
  if (!json.content) return json;
  if (json.type !== 'carveDiv' || !isListTable(json.attrs?.carve)) {
    return { ...json, content: json.content.map(child => mapCells(child, change)) };
  }
  const items = (list: JSONContent, map: (item: JSONContent) => JSONContent): JSONContent =>
    [...LISTS, 'taskList'].includes(list.type ?? '') ? { ...list, content: list.content?.map(map) } : list;
  const cell = (item: JSONContent): JSONContent => ({
    ...item, content: change(item.content ?? []).map(child => mapCells(child, change)),
  });
  return {
    ...json,
    content: json.content.map(list => items(list, row => ({ ...row, content: row.content?.map(cells => items(cells, cell)) }))),
  };
}

const isEmptyParagraph = (node: JSONContent | undefined): boolean => node?.type === 'paragraph' && !node.content?.length;
/** Nothing to write: spaces alone are trimmed when the cell is saved. */
const isBlankParagraph = (node: JSONContent | undefined): boolean => node?.type === 'paragraph'
  && (node.content ?? []).every(child => child.type === 'text' && !child.marks?.length && /^[ \t\r\n]*$/.test(child.text ?? ''));
const isPlaceholder = (node: JSONContent | undefined): boolean => node?.type === 'carveComment' && !node.attrs?.value && node.attrs?.carve?.form === 'line';

/** An empty item has no spelling and would be left out, which shifts the row: it is saved as an empty comment, as the engine's importer does. */
export const fillEmptyCells = (json: JSONContent): JSONContent => mapCells(json, content =>
  content.length === 1 && isBlankParagraph(content[0]) ? [{ ...content[0], content: [] }, { type: 'carveComment', attrs: { value: '', carve: { form: 'line' } } }] : content);

/** The reverse of `fillEmptyCells` for the editor, where such a cell is one to type in. */
export const openEmptyCells = (json: JSONContent): JSONContent => mapCells(json, content =>
  content.length === 2 && isEmptyParagraph(content[0]) && isPlaceholder(content[1]) ? [content[0]] : content);

/** How a cell joins another one (C2-X-076): `<` the cell to its left, `^` the cell above, or neither. */
type Span = '<' | '^' | null;
/** `clash` marks a cell that has to stay text and would join another one as it is written. */
interface Cell { pos: number; node: ProseMirrorNode; span: Span; clash?: boolean }
interface Row { pos: number; node: ProseMirrorNode; cells: Cell[] }
interface Grid { rows: Row[]; head: number; foot: number }

const pairOf = (table: ProseMirrorNode, key: string): string =>
  (table.attrs.carve as CarveData).attrs?.keyValues?.find(([name]) => name === key)?.[1] ?? '';
const countOf = (value: string): number => (/^\d+$/.test(value) ? Number(value) : 0);

/** The mark an item holds, which is one only as its whole, plain content. */
function markOf(item: ProseMirrorNode): Span {
  const paragraph = item.childCount === 1 ? item.firstChild : null;
  const text = paragraph?.type.name === 'paragraph' && paragraph.childCount === 1 ? paragraph.firstChild : null;
  const attrs = (item.attrs.carve as CarveData | null)?.attrs;
  if (!text?.isText || text.marks.length > 0 || (attrs && Object.keys(attrs).length > 0)) return null;
  return text.text === '<' || text.text === '^' ? text.text : null;
}

/** The `header-row` pair on the first item of a row, which makes it a header row. */
const headerRow = (item: ProseMirrorNode | undefined): [string, string] | undefined =>
  (item?.attrs.carve as CarveData | null | undefined)?.attrs?.keyValues?.find(([key]) => key === 'header-row');

/**
 * The rows and cells of a list table with every mark resolved, or null where its list is not rows of cells. A mark at
 * a position in `text` joins nothing.
 */
function readGrid(table: ProseMirrorNode, tablePos: number, text?: Set<number>): Grid | null {
  const list = table.lastChild;
  const titled = table.childCount === 2 && table.firstChild?.type.name === 'carveTitle';
  if (!list || !LISTS.includes(list.type.name) || (table.childCount !== 1 && !titled)) return null;
  const listPos = tablePos + 1 + (titled ? table.child(0).nodeSize : 0);
  const rows: Row[] = [];
  let valid = true;
  list.forEach((node, offset) => {
    const pos = listPos + 1 + offset;
    const lead = node.childCount === 2 && node.child(0).type.name === 'paragraph' && node.child(0).childCount === 0 ? node.child(0).nodeSize : 0;
    const list = node.lastChild;
    if (!list || !LISTS.includes(list.type.name) || node.childCount !== (lead ? 2 : 1)) { valid = false; return; }
    const cells: Cell[] = [];
    list.forEach((cell, at) => { cells.push({ pos: pos + 1 + lead + 1 + at, node: cell, span: null }); });
    rows.push({ pos, node, cells });
  });
  if (!valid) return null;
  const head = Math.min(countOf(pairOf(table, 'header-rows')), rows.length);
  const foot = rows.length - Math.min(countOf(pairOf(table, 'footer-rows')), rows.length - head);
  let data = false;
  rows.forEach(({ cells }, row) => {
    // The head, the foot and each body are groups of their own. A header row behind data rows starts a body.
    const heading = headerRow(cells[0]?.node) !== undefined;
    const starts = row === 0 || row === head || row === foot || (row > head && row < foot && heading && data);
    if (row >= head) data = starts ? !heading : data || !heading;
    const over = starts ? [] : rows[row - 1].cells;
    cells.forEach((cell, column) => {
      const mark = markOf(cell.node);
      let span: Span = null;
      if (mark === '<' && column > 0 && cells[column - 1].span !== '^') span = '<';
      // A cell over several columns has no cells below it that could join.
      if (mark === '^' && over[column] && over[column].span !== '<' && over[column + 1]?.span !== '<') span = '^';
      if (span && text?.has(cell.pos)) cell.clash = true;
      else cell.span = span;
    });
  });
  return { rows, head, foot };
}

interface Place extends Grid { table: ProseMirrorNode; tablePos: number; row: number; column: number }

/** The cell at the cursor, where the innermost table around it is a list table. */
function placeAt(state: EditorState): Place | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const table = $from.node(depth);
    if (table.type.name === 'table') return null;
    if (table.type.name !== 'carveDiv' || !isListTable(table.attrs.carve)) continue;
    const tablePos = $from.before(depth);
    const grid = readGrid(table, tablePos);
    if (grid === null || $from.depth < depth + 4) return null;
    const row = $from.index(depth + 1);
    return $from.node(depth + 3) === grid.rows[row]?.node.lastChild ? { ...grid, table, tablePos, row, column: $from.index(depth + 3) } : null;
  }
  return null;
}

function newCell(state: EditorState, mark: Span = null): ProseMirrorNode {
  const { listItem, paragraph } = state.schema.nodes;
  return listItem.create(null, paragraph.create(null, mark ? state.schema.text(mark) : null));
}

/** Set the pairs of the table in `tr`. One that `change` empties goes; one that was empty stays. */
function setPairs(tr: Transaction, { table, tablePos }: Place, change: (key: string, value: string) => string): void {
  const carve = table.attrs.carve as CarveData;
  const pairs = (carve.attrs?.keyValues ?? []).flatMap(([key, value]): Pairs => {
    const next = change(key, value);
    return next === '' && value !== '' ? [] : [[key, next]];
  });
  const { keyValues: _, ...attrs } = carve.attrs ?? {};
  tr.setNodeAttribute(tablePos, 'carve', { ...carve, attrs: pairs.length > 0 ? { ...attrs, keyValues: pairs } : attrs });
}

const add = (value: string, by: number): string => (countOf(value) + by > 0 ? String(countOf(value) + by) : '');

/** A comma-separated column setting with the entry of `column` doubled or taken out. An entry cannot be empty. */
function resizeEntries(key: string, value: string, column: number, times: 0 | 2): string {
  if (!['aligns', 'valigns', 'widths'].includes(key)) return value;
  return value.split(',').flatMap((entry, at) => (at === column ? Array<string>(times).fill(entry) : [entry])).join(',');
}

/**
 * The offset of the first text to type in, past the kit's empty paragraph in front of another block, which is not
 * shown. A cell without other text, such as one with only a comment, gives null and shows that paragraph.
 */
function textStart(cell: ProseMirrorNode): number | null {
  let at: number | null = null;
  cell.descendants((child, offset) => {
    if (at === null && child.isTextblock && (offset > 0 || child.childCount > 0)) at = offset;
    return at === null;
  });
  return at;
}

/**
 * Finish an edit with the cursor in the cell at `row` and `column`, or in the cell it is joined to. A mark that was
 * text before stays text, and one that no longer joins a cell leaves an empty cell. `moved` holds cells that took
 * the content of another one, by their position before the edit.
 */
function finish(tr: Transaction, before: Place, row: number, column: number, moved: number[] = []): Transaction {
  const { tablePos } = before;
  const text = new Set(moved.map(pos => tr.mapping.map(pos)));
  for (const { pos, node, span } of before.rows.flatMap(({ cells }) => cells)) {
    if (span || !markOf(node)) continue;
    const now = tr.mapping.mapResult(pos);
    if (!now.deleted) text.add(now.pos);
  }
  const { carveInline } = tr.doc.type.schema.nodes;
  const cells = readGrid(tr.doc.nodeAt(tablePos)!, tablePos, text)!.rows.flatMap(row => row.cells);
  for (const { pos, node, span, clash } of cells.reverse()) {
    const mark = markOf(node);
    // The text of the item starts behind the openings of the item and its paragraph.
    if (mark && clash) tr.replaceWith(pos + 2, pos + 3, carveInline.create({ carve: { type: 'literal_inline', value: mark } }));
    else if (mark && !span && !text.has(pos)) tr.delete(pos + 2, pos + 3);
  }
  const rows = readGrid(tr.doc.nodeAt(tablePos)!, tablePos)!.rows;
  let y = Math.min(row, rows.length - 1);
  let x = Math.min(column, rows[y].cells.length - 1);
  while (rows[y].cells[x].span === '^') y--;
  while (rows[y].cells[x].span === '<') x--;
  const { pos, node } = rows[y].cells[x];
  return tr.setSelection(TextSelection.create(tr.doc, pos + 2 + (textStart(node) ?? 0))).scrollIntoView();
}

export type TableEdit = 'addRow' | 'deleteRow' | 'addColumn' | 'deleteColumn';

/** The transaction for `edit` at the cursor's cell, or null where there is no list table or nothing would be left of it. */
export function editListTable(state: EditorState, edit: TableEdit): Transaction | null {
  const place = placeAt(state);
  if (place === null) return null;
  const { rows, head, foot, row, column } = place;
  const tr = state.tr;
  const resizeGroup = (by: number): void => setPairs(tr, place, (key, value) =>
    (key === 'header-rows' && row < head) || (key === 'footer-rows' && row >= foot) ? add(value, by) : value);

  if (edit === 'addRow') {
    // Below the whole cell, as in a pipe table. A row below the last header row opens the body.
    let last = row;
    while (rows[last + 1]?.cells[column]?.span === '^') last++;
    const cells = rows[row].cells.map((_, at) => newCell(state, rows[last + 1]?.cells[at]?.span === '^' ? '^' : null));
    const list = rows[row].node.lastChild!;
    tr.insert(rows[last].pos + rows[last].node.nodeSize,
      rows[row].node.type.create(null, [state.schema.nodes.paragraph.create(), list.type.create(list.attrs, cells)]));
    if (last + 1 !== head) resizeGroup(1);
    return finish(tr, place, last + 1, column);
  }

  if (edit === 'deleteRow') {
    if (rows.length === 1) return null;
    const moved: number[] = [];
    // A cell that goes on below keeps its content: it moves down to where its mark was.
    for (const [at, cell] of [...(rows[row + 1]?.cells ?? []).entries()].reverse()) {
      if (cell.span !== '^' || rows[row].cells[at].span !== null) continue;
      tr.replaceWith(cell.pos, cell.pos + cell.node.nodeSize, rows[row].cells[at].node);
      moved.push(cell.pos);
    }
    tr.delete(rows[row].pos, rows[row].pos + rows[row].node.nodeSize);
    resizeGroup(-1);
    return finish(tr, place, row, column, moved);
  }

  const headColumns = countOf(pairOf(place.table, 'header-cols'));
  if (edit === 'addColumn') {
    let last = column;
    while (rows[row].cells[last + 1]?.span === '<') last++;
    for (const { cells } of [...rows].reverse()) {
      // A row that is already shorter stays so: its missing cells are empty.
      if (cells.length <= last) continue;
      const { pos, node } = cells[last];
      tr.insert(pos + node.nodeSize, newCell(state, cells[last + 1]?.span === '<' ? '<' : null));
    }
    // The new column takes the setting of the one before it.
    setPairs(tr, place, (key, value) =>
      key === 'header-cols' && last + 1 < headColumns ? add(value, 1) : resizeEntries(key, value, last, 2));
    return finish(tr, place, row, last + 1);
  }

  if (Math.max(...rows.map(({ cells }) => cells.length)) === 1) return null;
  for (const { cells } of [...rows].reverse()) {
    if (cells.length <= column) continue;
    // The first column of a merged cell holds its content: its mark goes instead.
    const gone = cells[column].span !== '<' && cells[column + 1]?.span === '<' ? cells[column + 1] : cells[column];
    // The first cell of a row says that the row is a header row.
    const first = headerRow(cells[0].node);
    if (gone === cells[0] && cells.length > 1 && first && cells[1].span === null) {
      const carve = cells[1].node.attrs.carve as CarveData | null;
      const pairs = (carve?.attrs?.keyValues ?? []).filter(([key]) => key !== 'header-row');
      tr.setNodeAttribute(cells[1].pos, 'carve', { ...carve, attrs: { ...carve?.attrs, keyValues: [first, ...pairs] } });
    }
    if (cells.length > 1) tr.delete(gone.pos, gone.pos + gone.node.nodeSize);
    else tr.replaceWith(gone.pos, gone.pos + gone.node.nodeSize, newCell(state));
  }
  setPairs(tr, place, (key, value) =>
    key === 'header-cols' && column < headColumns ? add(value, -1) : resizeEntries(key, value, column, 0));
  return finish(tr, place, row, column);
}

/** Classes for what a list shows differently from the table it is: head rows, and the marks of merged cells. */
function tableClasses(doc: ProseMirrorNode): DecorationSet {
  const found: Decoration[] = [];
  const mark = (pos: number, node: ProseMirrorNode, name: string): void => { found.push(Decoration.node(pos, pos + node.nodeSize, { class: name })); };
  doc.descendants((table, tablePos) => {
    const grid = table.type.name === 'carveDiv' && isListTable(table.attrs.carve) ? readGrid(table, tablePos) : null;
    grid?.rows.forEach(({ pos, node, cells }, row) => {
      if (row < grid.head) mark(pos, node, 'list-table-head');
      for (const { pos, node, span } of cells) {
        if (span) mark(pos, node, span === '<' ? 'list-table-left' : 'list-table-up');
        else if (textStart(node) === null) mark(pos, node, 'list-table-bare');
      }
    });
  });
  return DecorationSet.create(doc, found);
}

export const ListTableView = Extension.create({
  name: 'listTableView',
  addProseMirrorPlugins: () => [new Plugin<DecorationSet>({
    state: { init: (_, state) => tableClasses(state.doc), apply: (tr, old) => (tr.docChanged ? tableClasses(tr.doc) : old) },
    props: { decorations(state) { return this.getState(state); } },
  })],
});

/** Whether the cursor stands in a list table whose rows and columns can be edited. */
export const inListTable = (state: EditorState): boolean => placeAt(state) !== null;
