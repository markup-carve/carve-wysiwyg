import { expect, it } from 'vitest';
import { carveToHtmlRaw } from '../src/carve-import';
import { renderDiagrams } from '../src/diagrams';

async function render(source: string): Promise<{ before: string; root: HTMLElement }> {
  const root = document.createElement('div');
  document.body.append(root);
  root.innerHTML = carveToHtmlRaw(source);
  const before = root.innerHTML;
  await renderDiagrams(root, () => true);
  return { before, root };
}

it.each(['chart', 'vega-lite'])('a container with the class %s keeps its content', async name => {
  const { before, root } = await render(`::: ${name}\nRevenue\n:::\n`);
  expect(root.textContent).toContain('Revenue');
  expect(root.innerHTML).toBe(before);
});

it.each([['chart', 'Chart.js'], ['vega-lite', 'Vega-Lite']])('a broken %s fence in a container of that class shows its error', async (name, kind) => {
  const { root } = await render(`::: ${name}\nRevenue\n\n\`\`\`${name}\n{"a":\n\`\`\`\n:::\n`);
  expect(root.querySelector('p')?.textContent).toBe('Revenue');
  expect(root.querySelector('pre')?.textContent).toContain('{"a":');
  expect(root.querySelectorAll('[role="alert"]')).toHaveLength(1);
  expect(root.querySelector('[role="alert"]')?.textContent).toMatch(new RegExp(`^${kind} could not render: `));
});
