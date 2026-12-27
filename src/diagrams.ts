/**
 * Client renderers for the preview's diagram fences beyond Mermaid. Each library loads only
 * when the preview holds a fence it reads; d2, PlantUML, WaveDrom and ABC stay source.
 */
import { sanitizeSvg } from '@markup-carve/carve/extensions';

type IsCurrent = () => boolean;

/** Chart.js charts and Vega views keep observers and listeners; each render pass releases the last one's. */
const disposers: Array<() => void> = [];

export function showDiagramError(node: HTMLElement, kind: string, error: unknown): void {
  node.classList.add('diagram-error');
  const message = document.createElement('p');
  message.className = 'diagram-error-message';
  message.setAttribute('role', 'alert');
  message.textContent = `${kind} could not render: ${error instanceof Error ? error.message : String(error)}`;
  node.after(message);
}

/** The `<script type="application/json">` child where a json-mode fence keeps its text. A container with its class has none. */
const fenceScript = (node: HTMLElement): Element | undefined =>
  Array.from(node.children).find(child => child.matches('script[type="application/json"]'));
const fenceText = (node: HTMLElement): string => fenceScript(node)?.textContent ?? '';

/** A failed json-mode fence shows its source, which its script child never displays. */
function showSource(node: HTMLElement, text: string): void {
  const pre = document.createElement('pre');
  pre.textContent = text;
  node.replaceChildren(pre);
}

/** Release the charts and views of the last render pass; call before the preview DOM is replaced. */
export function disposeDiagrams(): void {
  disposers.splice(0).forEach(dispose => dispose());
}

async function renderGraphviz(nodes: HTMLElement[], isCurrent: IsCurrent): Promise<void> {
  const viz = await (await import('@viz-js/viz')).instance();
  for (const node of nodes) {
    if (!isCurrent() || !node.isConnected) return;
    try {
      // Graphviz copies URL/href attributes into the SVG; the sanitizer drops links and scripts.
      const { svg, ok } = sanitizeSvg(viz.renderString(node.textContent ?? '', { format: 'svg' }));
      if (!ok) throw new Error('the SVG output did not pass the sanitizer');
      node.innerHTML = svg;
      node.classList.add('diagram-rendered');
    } catch (error) {
      showDiagramError(node, 'Graphviz', error);
    }
  }
}

/** A loader that fetches nothing, so a spec cannot pull remote data or open links from the preview. */
const NO_LOADER = {
  load: () => Promise.reject(new Error('the preview loads no external data')),
  sanitize: () => Promise.reject(new Error('the preview opens no links')),
  http: () => Promise.reject(new Error('the preview loads no external data')),
  file: () => Promise.reject(new Error('the preview reads no files')),
};

async function renderVegaLite(nodes: HTMLElement[], isCurrent: IsCurrent): Promise<void> {
  const embed = (await import('vega-embed')).default;
  for (const node of nodes) {
    if (!isCurrent() || !node.isConnected) return;
    const text = fenceText(node);
    try {
      const spec = JSON.parse(text);
      const target = document.createElement('div');
      node.replaceChildren(target);
      const result = await embed(target, spec as never, {
        mode: 'vega-lite',
        actions: false,
        renderer: 'svg',
        theme: document.documentElement.dataset.theme === 'light' ? undefined : 'dark',
        loader: NO_LOADER as never,
        config: { background: 'transparent' },
      });
      if (!isCurrent() || !node.isConnected) {
        result.finalize();
        return;
      }
      disposers.push(() => result.finalize());
      node.classList.add('diagram-rendered');
    } catch (error) {
      showSource(node, text);
      showDiagramError(node, 'Vega-Lite', error);
    }
  }
}

async function renderCharts(nodes: HTMLElement[], isCurrent: IsCurrent): Promise<void> {
  const { default: Chart } = await import('chart.js/auto');
  for (const node of nodes) {
    if (!isCurrent() || !node.isConnected) return;
    const text = fenceText(node);
    try {
      const config = JSON.parse(text);
      const canvas = document.createElement('canvas');
      node.replaceChildren(canvas);
      const chart = new Chart(canvas, config as never);
      disposers.push(() => chart.destroy());
      node.classList.add('diagram-rendered');
    } catch (error) {
      showSource(node, text);
      showDiagramError(node, 'Chart.js', error);
    }
  }
}

/** Render every Graphviz, Vega-Lite and Chart.js fence of `root`; stops once `isCurrent` turns false. */
export async function renderDiagrams(root: HTMLElement, isCurrent: IsCurrent): Promise<void> {
  disposeDiagrams();
  const graphviz = [...root.querySelectorAll<HTMLElement>('pre.graphviz')];
  const vega = [...root.querySelectorAll<HTMLElement>('div.vega-lite')].filter(fenceScript);
  const charts = [...root.querySelectorAll<HTMLElement>('div.chart')].filter(fenceScript);
  const jobs: Array<[HTMLElement[], string, (nodes: HTMLElement[], isCurrent: IsCurrent) => Promise<void>]> = [
    [graphviz, 'Graphviz', renderGraphviz],
    [vega, 'Vega-Lite', renderVegaLite],
    [charts, 'Chart.js', renderCharts],
  ];
  await Promise.all(jobs.filter(([nodes]) => nodes.length > 0).map(([nodes, kind, render]) =>
    render(nodes, isCurrent).catch(error => {
      if (isCurrent()) nodes.filter(node => node.isConnected).forEach(node => showDiagramError(node, kind, error));
    })));
}
