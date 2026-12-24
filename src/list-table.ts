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

const isListTable = (carve: CarveData | null | undefined): boolean => carve?.attrs?.classes?.includes('list-table') ?? false;
const LISTS = ['bulletList', 'orderedList'];

/** `json` with each list table's cells, as the contents of its cell items, passed through `change`. */
function mapCells(json: JSONContent, change: (content: JSONContent[]) => JSONContent[]): JSONContent {
  if (!json.content) return json;
  if (json.type !== 'carveDiv' || !isListTable(json.attrs?.carve)) {
    return { ...json, content: json.content.map(child => mapCells(child, change)) };
  }
  const items = (list: JSONContent, map: (item: JSONContent) => JSONContent): JSONContent =>
    LISTS.includes(list.type ?? '') ? { ...list, content: list.content?.map(map) } : list;
  const cell = (item: JSONContent): JSONContent => ({
    ...item, content: change(item.content ?? []).map(child => mapCells(child, change)),
  });
  return {
    ...json,
    content: json.content.map(list => items(list, row => ({ ...row, content: row.content?.map(cells => items(cells, cell)) }))),
  };
}

const isEmptyParagraph = (node: JSONContent | undefined): boolean => node?.type === 'paragraph' && !node.content?.length;
const isPlaceholder = (node: JSONContent | undefined): boolean => node?.type === 'carveComment' && !node.attrs?.value && node.attrs?.carve?.form === 'line';

/** An empty item has no spelling and would be left out, which shifts the row: it is saved as an empty comment, as the engine's importer does. */
export const fillEmptyCells = (json: JSONContent): JSONContent => mapCells(json, content =>
  content.length === 1 && isEmptyParagraph(content[0]) ? [content[0], { type: 'carveComment', attrs: { value: '', carve: { form: 'line' } } }] : content);

/** The reverse of `fillEmptyCells` for the editor, where such a cell is one to type in. */
export const openEmptyCells = (json: JSONContent): JSONContent => mapCells(json, content =>
  content.length === 2 && isEmptyParagraph(content[0]) && isPlaceholder(content[1]) ? [content[0]] : content);

interface Grid {
  table: ProseMirrorNode;
  tablePos: number;
  /** The cell items of each row, with the position of each and of the end of the row's list. */
  rows: { pos: number; node: ProseMirrorNode; cells: { pos: number; node: ProseMirrorNode }[]; end: number }[];
  row: number;
  column: number;
}

/** The innermost list table around the cursor, or null where its lists are not rows of cells. */
function gridAt(state: EditorState): Grid | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const table = $from.node(depth);
    if (table.type.name !== 'carveDiv' || !isListTable(table.attrs.carve)) continue;
    const list = table.firstChild;
    if (table.childCount !== 1 || !list || !LISTS.includes(list.type.name) || $from.depth < depth + 4) return null;
    const tablePos = $from.before(depth);
    const rows: Grid['rows'] = [];
    let valid = true;
    list.forEach((node, offset) => {
      const pos = tablePos + 2 + offset;
      const lead = node.childCount === 2 && isEmptyParagraph(node.child(0).toJSON()) ? node.child(0).nodeSize : 0;
      const cells = node.lastChild;
      if (!cells || !LISTS.includes(cells.type.name) || node.childCount !== (lead ? 2 : 1)) { valid = false; return; }
      const start = pos + 1 + lead + 1;
      const found: Grid['rows'][number]['cells'] = [];
      cells.forEach((cell, at) => { found.push({ pos: start + at, node: cell }); });
      rows.push({ pos, node, cells: found, end: start + cells.content.size });
    });
    if (!valid || $from.node(depth + 3) !== rows[$from.index(depth + 1)]?.node.lastChild) return null;
    return { table, tablePos, rows, row: $from.index(depth + 1), column: $from.index(depth + 3) };
  }
  return null;
}

const markOf = (cell: { node: ProseMirrorNode } | undefined): string | null =>
  cell && cell.node.childCount === 1 && ['<', '^'].includes(cell.node.textContent) ? cell.node.textContent : null;

/** The mark at `column` of `row`, with a `<` in a row that belongs to a cell above read as `^`. */
function above(grid: Grid, row: number, column: number): boolean {
  let at = column;
  while (at > 0 && markOf(grid.rows[row]?.cells[at]) === '<') at--;
  return markOf(grid.rows[row]?.cells[at]) === '^';
}

function newCell(state: EditorState, mark: string | null): ProseMirrorNode {
  const { listItem, paragraph } = state.schema.nodes;
  return listItem.create(null, paragraph.create(null, mark ? state.schema.text(mark) : null));
}

/** Set the pairs of the table in `tr`; a pair with an empty value goes. */
function setPairs(tr: Transaction, grid: Grid, change: (key: string, value: string) => string): void {
  const carve = grid.table.attrs.carve as CarveData;
  const pairs = (carve.attrs?.keyValues ?? []).map(([key, value]): [string, string] => [key, change(key, value)]).filter(([, value]) => value !== '');
  const { keyValues: _, ...attrs } = carve.attrs ?? {};
  tr.setNodeAttribute(grid.tablePos, 'carve', { ...carve, attrs: pairs.length > 0 ? { ...attrs, keyValues: pairs } : attrs });
}

const isList = (key: string): boolean => ['aligns', 'valigns', 'widths'].includes(key);

/** A comma-separated column setting with the entry of `column` doubled or taken out. An entry cannot be empty. */
function resizeEntries(value: string, column: number, times: 0 | 2): string {
  return value.split(',').flatMap((entry, at) => (at === column ? Array<string>(times).fill(entry) : [entry])).join(',');
}

const count = (value: string, by: number): string => (/^\d+$/.test(value) && Number(value) + by > 0 ? String(Number(value) + by) : '');

function placeCursor(tr: Transaction, pos: number): Transaction {
  return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)))).scrollIntoView();
}

export type TableEdit = 'addRow' | 'deleteRow' | 'addColumn' | 'deleteColumn';

/** The transaction for `edit` at the cursor's cell, or null where there is no list table or nothing would be left of it. */
export function editListTable(state: EditorState, edit: TableEdit): Transaction | null {
  const grid = gridAt(state);
  if (grid === null) return null;
  const { rows, row, column } = grid;
  const tr = state.tr;
  const pairOf = (key: string): number => Number((grid.table.attrs.carve as CarveData).attrs?.keyValues?.find(([name]) => name === key)?.[1] ?? 0);
  const inHead = row < pairOf('header-rows');
  const inFoot = row >= rows.length - pairOf('footer-rows');

  if (edit === 'addRow') {
    // Below the whole cell, as in a pipe table. A row below the last header row opens the body.
    let last = row;
    while (last + 1 < rows.length && above(grid, last + 1, column)) last++;
    const next = rows[last + 1];
    const cells = rows[row].cells.map((_, at) => newCell(state, next && above(grid, last + 1, at) ? markOf(next.cells[at]) : null));
    const list = rows[row].node.lastChild!;
    const { paragraph } = state.schema.nodes;
    const at = rows[last].pos + rows[last].node.nodeSize;
    tr.insert(at, rows[row].node.type.create(null, [paragraph.create(), list.type.create(list.attrs, cells)]));
    if (inHead && last + 1 < pairOf('header-rows')) setPairs(tr, grid, (key, value) => (key === 'header-rows' ? count(value, 1) : value));
    else if (inFoot) setPairs(tr, grid, (key, value) => (key === 'footer-rows' ? count(value, 1) : value));
    return placeCursor(tr, at + 5);
  }

  if (edit === 'deleteRow') {
    if (rows.length === 1) return null;
    const next = rows[row + 1];
    // A cell that goes on below keeps its content: it moves down to where its mark was.
    const moves = next ? next.cells.filter((cell, at) => markOf(cell) === '^' && markOf(rows[row].cells[at]) !== '^')
      .map(cell => ({ cell, from: rows[row].cells[next.cells.indexOf(cell)] })) : [];
    for (const { cell, from } of moves.reverse()) if (from) tr.replaceWith(cell.pos, cell.pos + cell.node.nodeSize, from.node);
    tr.delete(rows[row].pos, rows[row].pos + rows[row].node.nodeSize);
    if (inHead) setPairs(tr, grid, (key, value) => (key === 'header-rows' ? count(value, -1) : value));
    else if (inFoot) setPairs(tr, grid, (key, value) => (key === 'footer-rows' ? count(value, -1) : value));
    return placeCursor(tr, Math.min(rows[row].pos, tr.mapping.map(rows[rows.length - 1].pos)) + 3);
  }

  const inHeadColumn = column < pairOf('header-cols');
  if (edit === 'addColumn') {
    let last = column;
    while (markOf(rows[row].cells[last + 1]) === '<') last++;
    for (const { cells, end } of [...rows].reverse()) {
      // A row that is already shorter stays so: its missing cells are empty.
      if (cells.length <= last) continue;
      const next = cells[last + 1];
      tr.insert(next?.pos ?? end, newCell(state, markOf(next) === '<' ? '<' : null));
    }
    // An entry of these lists cannot be empty, so the new column takes the setting of the one before it.
    setPairs(tr, grid, (key, value) => {
      if (key === 'header-cols') return inHeadColumn && last + 1 < Number(value) ? count(value, 1) : value;
      return isList(key) ? resizeEntries(value, last, 2) : value;
    });
    return placeCursor(tr, tr.mapping.slice(0, tr.steps.length).map(rows[row].cells[last + 1]?.pos ?? rows[row].end, -1) + 2);
  }

  if (Math.max(...rows.map(({ cells }) => cells.length)) === 1) return null;
  for (const { cells } of [...rows].reverse()) {
    if (cells.length <= column) continue;
    // The first column of a merged cell holds its content: its mark goes instead.
    const gone = markOf(cells[column]) !== '<' && markOf(cells[column + 1]) === '<' ? cells[column + 1] : cells[column];
    if (cells.length > 1) tr.delete(gone.pos, gone.pos + gone.node.nodeSize);
    else tr.replaceWith(gone.pos, gone.pos + gone.node.nodeSize, newCell(state, null));
  }
  setPairs(tr, grid, (key, value) => {
    if (key === 'header-cols') return inHeadColumn ? count(value, -1) : value;
    return isList(key) ? resizeEntries(value, column, 0) : value;
  });
  return placeCursor(tr, tr.mapping.map(rows[row].cells[Math.min(column, rows[row].cells.length - 1)].pos, -1) + 2);
}

/** Classes for what a list shows differently from the table it is: head rows, and the marks of merged cells. */
function tableClasses(doc: ProseMirrorNode): DecorationSet {
  const found: Decoration[] = [];
  const mark = (pos: number, node: ProseMirrorNode, name: string): void => { found.push(Decoration.node(pos, pos + node.nodeSize, { class: name })); };
  doc.descendants((table, tablePos) => {
    const list = table.type.name === 'carveDiv' && isListTable(table.attrs.carve) ? table.firstChild : null;
    if (!list || !LISTS.includes(list.type.name)) return;
    const head = Number((table.attrs.carve as CarveData).attrs?.keyValues?.find(([key]) => key === 'header-rows')?.[1] ?? 0);
    list.forEach((row, offset, index) => {
      const rowPos = tablePos + 2 + offset;
      if (index < head) mark(rowPos, row, 'list-table-head');
      const cells = row.lastChild;
      if (!cells || !LISTS.includes(cells.type.name)) return;
      const start = rowPos + row.nodeSize - 1 - cells.nodeSize + 1;
      cells.forEach((node, at, column) => {
        const span = markOf({ node });
        // In the first column, or the first row of the head or the body, a mark joins nothing and is text.
        if (span === '<' && column > 0) mark(start + at, node, 'list-table-left');
        if (span === '^' && index > 0 && index !== head) mark(start + at, node, 'list-table-up');
      });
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
export const inListTable = (state: EditorState): boolean => gridAt(state) !== null;
