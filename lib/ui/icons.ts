import type { List } from '../types';

const NS = 'http://www.w3.org/2000/svg';

export const SEARCH = 'M10 3a7 7 0 1 0 4.3 12.5l5.1 5.1 1.4-1.4-5.1-5.1A7 7 0 0 0 10 3Zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z';
export const PLUS = 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7Z';
const CHECK = 'M9.5 18.5 3.4 12.4 5.6 10.2l3.9 3.9 8.9-8.9 2.2 2.2Z';

const KINDS: Record<List['kind'], readonly [color: string, path: string]> = {
  favorites: ['rgb(179,38,30)', 'M12 21 3.9 12.9A5.3 5.3 0 0 1 11.4 5.4L12 6l.6-.6a5.3 5.3 0 0 1 7.5 7.5Z'],
  'want-to-go': ['rgb(20,108,46)', 'M5 3h8.6l.6 2H20v10h-6.6l-.6-2H7v8H5Z'],
  'travel-plans': ['rgb(0,104,118)', 'M8 6V3h8v3h5v14H3V6Zm2 0h4V5h-4ZM5 8v10h14V8Z'],
  'saved-places': ['rgb(0,104,118)', 'M5 3h14v18l-7-3-7 3Zm2 2v13l5-2.2 5 2.2V5Z'],
  starred: ['rgb(148,87,0)', 'M12 17.3 18.2 21l-1.7-7L22 9.2l-7.2-.6L12 2 9.2 8.6 2 9.2 7.5 14l-1.7 7Z'],
  own: ['rgb(38,103,114)', 'M3 5h2v2H3Zm4 0h14v2H7Zm-4 6h2v2H3Zm4 0h14v2H7Zm-4 6h2v2H3Zm4 0h14v2H7Z'],
};

export function svg(path: string, color = 'currentColor'): SVGSVGElement {
  const node = document.createElementNS(NS, 'svg');
  node.setAttribute('viewBox', '0 0 24 24');
  node.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(NS, 'path');
  shape.setAttribute('d', path);
  shape.setAttribute('fill', color);
  shape.setAttribute('fill-rule', 'evenodd');
  node.append(shape);
  return node;
}

/** The list's icon, with the check badge that the styles show on a saved row. */
export function listIcon({ kind, emoji }: List): HTMLElement {
  const [color, path] = KINDS[kind];
  const badge = svg(CHECK);
  badge.setAttribute('class', 'badge');
  const node = document.createElement('span');
  node.className = 'icon';
  node.setAttribute('aria-hidden', 'true');
  node.append(emoji ?? svg(path, color), badge);
  return node;
}
