// What the store's pictures and film share: the welcome page's city, and the built extension on tests/fake-google.ts.

import { readFileSync } from 'node:fs';
import { stage, type Stage } from '../tests/e2e/harness';
import { trueList } from '../tests/fake-google';
import urls from '../tests/fixtures/urls.json' with { type: 'json' };

const read = (path: string) => readFileSync(path, 'utf8');
const uri = (path: string) => `data:image/svg+xml;base64,${readFileSync(path).toString('base64')}`;
const page = read('entrypoints/welcome/index.html');
const undo = page.match(/<filter id="dark"[^]*?<\/filter>/)![0];
const pin = page.match(/<svg viewBox="-1 -1 30 41"[^]*?<\/svg>/)![0];

export const city = `
  <style>
    :root { color-scheme: dark; --paper: #0e2024; --ink: #d9ecee; --muted: #9dbcc1; }
    * { box-sizing: border-box; margin: 0; }
    body { overflow: hidden; background: var(--paper); color: var(--ink); font: 20px/1.35 Optima, Candara, sans-serif; text-align: center; }
    .city { position: fixed; width: 2160px; left: 50%; top: 50%; translate: var(--at, -50% -50%); }
    .google { position: fixed; border-radius: 20px; backdrop-filter: url(#dark); box-shadow: 0 1px 3px #0005, 0 8px 28px #0006; }
    .google > * { position: absolute; left: 50%; translate: -50%; }
    .google b { bottom: 22px; padding: 13px 26px 13px 20px; border-radius: 99px; background: #fff; color: #1f1f1f; box-shadow: 0 1px 3px #0004, 0 2px 8px #0002; font: 500 24px/1 Roboto, Arial, sans-serif; white-space: nowrap; }
    .google b::before { content: ''; display: inline-block; width: 22px; height: 22px; margin-right: 12px; vertical-align: -4px; background: url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7" fill="none" stroke="%235f6368" stroke-width="2.6"/><path d="m15.5 15.5 6 6" stroke="%235f6368" stroke-width="2.6"/></svg>') }
    .google b::after { content: ''; display: inline-block; width: 2px; height: 26px; margin-left: 3px; vertical-align: -5px; background: #014f5a; }
    .card { position: fixed; border: 1px solid; background: var(--paper); box-shadow: 0 0 0 6px var(--paper), 0 0 0 9px var(--ink); }
    h1 { font-size: 46px; font-weight: 600; line-height: 1.1; text-wrap: balance; }
    p { margin-top: 16px; color: var(--muted); text-wrap: balance; }
    .name { display: flex; align-items: center; justify-content: center; gap: 12px; font-weight: 600; white-space: nowrap; }
  </style>
  <svg width="0" height="0" style="position:absolute">${undo}</svg>
  <img class="city" src="${uri('entrypoints/welcome/city.svg')}">`;
export const name = (size: number) => `<div class="name"><img src="${uri('assets/icon.svg')}" width="${size}" height="${size}">List Search for Google Maps</div>`;

const LISTS = [
  ['Favorites', '', 1], ['Want to go', '', 2], ['Coffee in Tokyo', '☕', 3], ['Bookshops', '📚', 3], ['Ramen', '🍜', 3], ['Rainy days', '🌧️', 3],
  ['Tokyo with kids', '🎠', 3], ['Books and coffee', '☕', 3], ['Sunday bakeries', '🥐', 3], ['Parks', '🌳', 3], ['Date night', '🕯️', 3], ['Museums', '🏛️', 3],
  ['Picnic spots', '🧺', 3], ['Lisbon', '🇵🇹', 3], ['Coffee near work', '☕', 3], ['Record stores', '🎧', 3], ['Swimming', '🏊', 3], ['Secondhand', '🧥', 3],
].map(([label, emoji, type], i) => trueList(type as number, `Fixture${i}`, label as string, 100 - i, { emoji: emoji as string, others: (i * 7) % 23 + 2 }));


const books = urls.find((u) => u.case.startsWith('opened directly'))!.url;
/** The fake Google marks its built-in lists with their language, which no person would see. */
export const show = (play: (s: Stage) => Promise<void>) => stage(books, {}, { lists: LISTS }, async (s) => {
  s.answer = async (url) => {
    const reply = await s.google.handle(url);
    return reply && { ...reply, body: reply.body.replaceAll(' (en-US)', '') };
  };
  await s.page.emulateMedia({ colorScheme: 'dark' });
  await play(s);
});

export const draw = (s: Stage, html: string) => s.page.evaluate((html) => {
  document.querySelector('#stage')?.remove();
  document.querySelector<HTMLElement>('#panel')!.style.opacity = '0';
  const node = document.createElement('div');
  node.id = 'stage';
  node.style.pointerEvents = 'none';
  node.innerHTML = html;
  document.body.append(node);
  return Promise.all([...node.querySelectorAll('img')].map((img) => img.decode()));
}, html);

/** The picker's window, and a card beside it. */
export const scene = (headline: string, subhead: string) => `${city}
  <div class="google" style="left:36px;top:36px;width:760px;height:calc(100% - 72px)"><div style="left:78%;top:150px">${pin.replace('<svg', '<svg height="76"')}</div></div>
  <div class="card" style="right:52px;top:50%;translate:0 -50%;width:500px;padding:48px 32px 44px"><h1>${headline}</h1><p>${subhead}</p></div>`;

export const window = (w: number, h: number, top: number, text = 'ramen', scale = 1) =>
  `<div class="google" style="left:calc(50% - ${w / 2}px);top:${top}px;width:${w}px;height:${h}px"><div style="top:${14 * scale}px">${pin.replace('<svg', `<svg height="${64 * scale}"`)}</div><b style="${scale < 1 ? `zoom:${scale}` : ''}">${text}</b></div>`;
/** A card with the window's height cut out of it, `cut` below its top. */
export const box = (w: number, top: number, h: number, cut: number, hole: number, html: string) =>
  `<div class="card" style="left:calc(50% - ${w / 2}px);top:${top}px;width:${w}px;height:${h}px;clip-path:polygon(evenodd,-9px -9px,${w + 9}px -9px,${w + 9}px ${h + 9}px,-9px ${h + 9}px,-9px -9px,-9px ${cut}px,${w + 9}px ${cut}px,${w + 9}px ${cut + hole}px,-9px ${cut + hole}px,-9px ${cut}px)">${html}</div>`;

export const social = city + box(760, 60, 520, 206, 176, `<h1 style="margin-top:38px;font-size:58px">Search your lists<br>when you save a place</h1><div style="position:absolute;inset:auto 0 34px;font-size:26px">${name(42)}</div>`) + window(920, 176, 266);
