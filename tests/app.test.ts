/** The app itself, on the page of index.html. */
import { beforeAll, expect, it } from 'vitest';
import indexHtml from '../index.html?raw';
import styles from '../src/style.css?raw';

const $ = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;

beforeAll(async () => {
  const page = new DOMParser().parseFromString(indexHtml, 'text/html');
  page.querySelectorAll('script').forEach(script => script.remove());
  document.body.innerHTML = page.body.innerHTML;
  await import('../src/main');
});

function chooseCrossReference(source: string): void {
  $<HTMLTextAreaElement>('#carve-import').value = source;
  $('#load-carve').click();
  $('#open-insert').click();
  [...document.querySelectorAll<HTMLButtonElement>('#recipe-list button')].find(button => button.textContent?.startsWith('Cross-reference'))!.click();
}

it('the cross-reference picker inserts the target it shows', () => {
  chooseCrossReference('= Custom heading\n\nBody\n');
  expect($<HTMLSelectElement>('#target-select').value).toBe('Custom-heading');
  expect($<HTMLInputElement>('#recipe-fields [name="target"]').value).toBe('Custom-heading');
  expect($<HTMLTextAreaElement>('#recipe-preview').value).toBe('</#Custom-heading>\n');
  $('#insert-recipe').click();
  expect($<HTMLTextAreaElement>('#carve-source').value).toContain('</#Custom-heading>');
});

it('a chosen structure takes the place of the list and its search', () => {
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = styles;
  const shown = () => ['#recipe-search-label', '#recipe-list'].filter(part => getComputedStyle($(part)).display !== 'none');
  chooseCrossReference('Body\n');
  expect(shown()).toEqual([]);
  $('#recipe-back').click();
  expect(shown()).toEqual(['#recipe-search-label', '#recipe-list']);
  style.remove();
});

it('the cross-reference picker keeps its example without a heading to refer to', () => {
  chooseCrossReference('Body\n');
  expect($<HTMLInputElement>('#recipe-fields [name="target"]').value).toBe('figure-1');
});
