import type { Diagnostic } from '@markup-carve/carve';

/** A `hint` finding is advisory: the document is well formed. */
export const isLintHint = (finding: Diagnostic): boolean => finding.severity === 'hint';

/** Where findings lie in one source. It is read once, however many findings it has. */
export interface LintPositions {
  /** The finding's range in UTF-16 units; 0.2 ranges count UTF-8 bytes (C2-A-173). */
  range(finding: Diagnostic): { start: number; end: number };
  label(finding: Diagnostic): string;
}

export function lintPositions(source: string): LintPositions {
  // The UTF-16 index for each byte. A byte inside a character stands for the end of it.
  const indexes = new Uint32Array(source.length * 3 + 1);
  const lineFeeds: number[] = [];
  let bytes = 0;
  for (let index = 0; index < source.length;) {
    const code = source.codePointAt(index) as number;
    if (code === 10) lineFeeds.push(index);
    index += code > 0xffff ? 2 : 1;
    for (let size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4; size > 0; size -= 1) indexes[++bytes] = index;
  }
  const toIndex = (byteOffset: number): number => (byteOffset <= bytes ? indexes[Math.max(byteOffset, 0)] : source.length);
  const lineAt = (index: number): number => {
    let low = 0;
    let high = lineFeeds.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (lineFeeds[middle] < index) low = middle + 1;
      else high = middle;
    }
    return low + 1;
  };
  const range = (finding: Diagnostic): { start: number; end: number } => {
    const start = toIndex(finding.range?.startOffset ?? 0);
    return { start, end: Math.max(start, toIndex(finding.range?.endOffset ?? 0)) };
  };
  return {
    range,
    label: finding => `Line ${finding.range ? lineAt(range(finding).start) : '?'} · ${isLintHint(finding) ? 'Hint · ' : ''}${finding.code}: ${finding.message}`,
  };
}
