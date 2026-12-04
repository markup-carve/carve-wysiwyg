import { Extension } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { TableMap } from '@tiptap/pm/tables';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

interface CarveCell { align?: string }
interface CarveTable { columns?: { resolvedAlign?: string | null }[] }

/** Show each cell with its own alignment, or else its column's: the kit keeps both as data only. */
export function tableAlignment(doc: Node): DecorationSet {
  const found: Decoration[] = [];
  doc.descendants((table, pos) => {
    if (table.type.spec.tableRole !== 'table') return;
    const columns = (table.attrs.carve as CarveTable | null)?.columns ?? [];
    const map = TableMap.get(table);
    for (const offset of new Set(map.map)) {
      const cell = table.nodeAt(offset);
      if (!cell) continue;
      const align = (cell.attrs.carve as CarveCell | null)?.align ?? columns[map.colCount(offset)]?.resolvedAlign;
      if (align !== 'left' && align !== 'center' && align !== 'right') continue;
      const start = pos + 1 + offset;
      found.push(Decoration.node(start, start + cell.nodeSize, { style: `text-align: ${align}` }));
    }
  });
  return DecorationSet.create(doc, found);
}

export const TableAlignment = Extension.create({
  name: 'tableAlignment',
  addProseMirrorPlugins() {
    const plugin: Plugin<DecorationSet> = new Plugin<DecorationSet>({
      state: {
        init: (_, state) => tableAlignment(state.doc),
        apply: (tr, old) => (tr.docChanged ? tableAlignment(tr.doc) : old),
      },
      props: { decorations: state => plugin.getState(state) },
    });
    return [plugin];
  },
});
