import { describe, it, expect } from 'vitest';
import { carveToHtmlRaw } from '../src/carve-import';
import { enhanceMediaEmbeds } from '../src/media-embed';

function preview(carve: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = carveToHtmlRaw(carve);
  enhanceMediaEmbeds(host);
  return host;
}

describe('enhanceMediaEmbeds', () => {
  it('turns a YouTube leaf line into a button and loads no frame before the click', () => {
    const host = preview('::youtube[dQw4w9WgXcQ]\n');
    expect(host.querySelector('iframe')).toBeNull();
    const button = host.querySelector<HTMLButtonElement>('.media-embed-load');
    expect(button?.textContent).toContain('dQw4w9WgXcQ');
    button?.click();
    const frame = host.querySelector('iframe');
    expect(frame?.getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-presentation');
  });

  it('loads an inline Vimeo use with do-not-track', () => {
    const host = preview('Watch :vimeo[76979871] now.\n');
    host.querySelector<HTMLButtonElement>('.media-embed-load')?.click();
    expect(host.querySelector('iframe')?.getAttribute('src')).toBe('https://player.vimeo.com/video/76979871?dnt=1');
  });

  it('marks an ID that is no video ID and adds no button', () => {
    const host = preview('::youtube[javascript:alert(1)]\n');
    expect(host.querySelector('.media-embed-load')).toBeNull();
    expect(host.querySelector('.media-embed-invalid')).not.toBeNull();
  });
});
