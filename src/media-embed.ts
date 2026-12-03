/**
 * Click-to-load players for `::youtube[ID]`, `:youtube[ID]`, `::vimeo[ID]` and `:vimeo[ID]`.
 * carve-js has no media-embed extension, so the engine writes these as `ext-youtube` and
 * `ext-vimeo` elements holding the ID; the preview contacts no provider until a click.
 */

const PROVIDERS: Record<string, { label: string; id: RegExp; src: (id: string) => string }> = {
  youtube: {
    label: 'YouTube',
    id: /^[A-Za-z0-9_-]{11}$/,
    src: id => `https://www.youtube-nocookie.com/embed/${id}`,
  },
  vimeo: {
    label: 'Vimeo',
    id: /^\d{6,12}$/,
    src: id => `https://player.vimeo.com/video/${id}?dnt=1`,
  },
};

function player(provider: string, id: string, inline: boolean): HTMLIFrameElement {
  const { label, src } = PROVIDERS[provider];
  const frame = document.createElement('iframe');
  frame.className = inline ? 'media-embed-frame media-embed-inline' : 'media-embed-frame';
  frame.src = src(id);
  frame.title = `${label} video ${id}`;
  frame.allow = 'encrypted-media; picture-in-picture; fullscreen';
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
  frame.allowFullscreen = true;
  return frame;
}

/** Replace each provider element of `root` with a button that loads its player when clicked. */
export function enhanceMediaEmbeds(root: HTMLElement): void {
  for (const provider of Object.keys(PROVIDERS)) {
    root.querySelectorAll<HTMLElement>(`.ext-${provider}`).forEach(node => {
      const id = (node.textContent ?? '').trim();
      const { label, id: valid } = PROVIDERS[provider];
      if (!valid.test(id)) {
        node.classList.add('media-embed-invalid');
        node.title = `Not a ${label} video ID`;
        return;
      }
      const inline = node.tagName === 'SPAN';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = inline ? 'media-embed-load media-embed-inline' : 'media-embed-load';
      button.textContent = `▶ Load ${label} video ${id}`;
      button.title = `Loads the player from ${new URL(PROVIDERS[provider].src(id)).host}`;
      button.addEventListener('click', () => button.replaceWith(player(provider, id, inline)));
      node.replaceChildren(button);
      node.classList.add('media-embed');
    });
  }
}
