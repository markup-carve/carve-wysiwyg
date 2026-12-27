import { describe, expect, it } from 'vitest';
import { type Diagnostic, lint } from '@markup-carve/carve';
import { lintPositions } from '../src/lint-findings';

const finding = (startOffset: number, endOffset: number): Diagnostic =>
  ({ code: 'unresolved-footnote', severity: 'warning', channel: 'lint', message: 'm', range: { startOffset, endOffset } });

describe('the positions of lint findings', () => {
  it('counts bytes, also inside a character and behind the end', () => {
    const positions = lintPositions('é€😀\nx');
    expect([[0, 2], [2, 5], [5, 9], [6, 8], [10, 11], [11, 99]].map(([start, end]) => positions.range(finding(start, end))))
      .toEqual([[0, 1], [1, 2], [2, 4], [4, 4], [5, 6], [6, 6]].map(([start, end]) => ({ start, end })));
  });

  it('names the line', () => {
    const positions = lintPositions('é\r\n\nx\n');
    expect([0, 3, 4, 5, 6].map(at => positions.label(finding(at, at)).split(' ·')[0])).toEqual(['Line 1', 'Line 1', 'Line 2', 'Line 3', 'Line 3']);
  });

  it('reads a long source once for all its findings', () => {
    let reads = 0;
    const text = 'A missing note[^example].\n\n'.repeat(500);
    const source = Object.assign(Object(text), { codePointAt(index: number) { reads += 1; return text.codePointAt(index); } }) as string;
    const positions = lintPositions(source);
    const labels = lint(text).map(positions.label);
    expect(labels).toHaveLength(500);
    expect(labels[499]).toMatch(/^Line 999 · unresolved-footnote: /);
    expect(reads).toBe(text.length);
  });
});
