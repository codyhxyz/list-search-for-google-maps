// Draws the store's pictures and the link preview. Run it from the repo root: npx tsx screenshots/stage.mts

import { mkdirSync } from 'node:fs';
import type { Stage } from '../tests/e2e/harness';
import { screenshots } from './config';
import { box, city, draw, name, scene, show, social, window } from './set.mts';

const act: Record<string, (s: Stage) => Promise<void>> = {
  search: async (s) => { await s.pressSave(); await s.see('Ramen'); await s.type('book'); await s.see('Bookshops'); },
  'any-order': async (s) => { await s.pressSave(); await s.see('Ramen'); await s.type('tokyo coffee'); await s.see('Coffee in Tokyo'); },
  'several-lists': async (s) => {
    await s.pressSave();
    await s.see('Ramen');
    for (const list of ['Bookshops', 'Rainy days']) { await s.click(list); await s.see(`Saved to ${list}`); }
  },
  'new-list': async (s) => { await s.pressSave(); await s.see('Ramen'); await s.type('Poetry'); await s.see('Create “Poetry”'); },
  'find-a-list': async (s) => { await s.command('find'); await s.see('Your lists', 'Ramen'); },
};

const out = '.output/screenshots';
mkdirSync(out, { recursive: true });
mkdirSync('.output/promo-tiles', { recursive: true });

const tile = (path: string, width: number, height: number, html: string) => show(async (s) => {
  await s.page.setViewportSize({ width, height });
  await draw(s, html);
  await s.page.waitForTimeout(200);
  await s.page.screenshot({ path });
});

await Promise.all(screenshots.map(({ id, headline, subhead }) => show(async (s) => {
  await draw(s, scene(headline, subhead));
  await act[id]!(s);
  await s.page.waitForTimeout(400);
  await s.page.screenshot({ path: `${out}/${id}.png` });
})));
await Promise.all([
  tile('.output/promo-tiles/small.png', 440, 280, city + box(310, 34, 212, 32, 118, `<div style="position:absolute;inset:auto 0 18px;font-size:17px">${name(26)}</div>`) + window(380, 118, 66, 'ramen', .8)),
  tile('.output/promo-tiles/marquee.png', 1400, 560, city + box(760, 48, 464, 176, 164, `<h1 style="margin-top:30px;font-size:54px">Search your lists<br>when you save a place</h1><div style="position:absolute;inset:auto 0 28px;font-size:24px">${name(38)}</div>`) + window(920, 164, 224)),
  tile('docs/social.png', 1280, 640, social),
]);
