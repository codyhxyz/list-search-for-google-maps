// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, vi } from 'vitest';
import { welcomeConfig } from '../entrypoints/welcome/config';

const dir = resolve(import.meta.dirname, '../entrypoints/welcome');
/** In a template, so nothing on the page loads or runs. */
const parse = () => {
  const template = document.createElement('template');
  template.innerHTML = readFileSync(resolve(dir, 'index.html'), 'utf8');
  return template.content;
};
const values = (selector: string, name: string) =>
  [...parse().querySelectorAll(selector)].map((el) => el.getAttribute(name) ?? '');

test('every relative link and script is a file that exists', () => {
  const local = [...values('[src]', 'src'), ...values('[href]', 'href'), ...values('[data]', 'data')].filter((v) => !v.startsWith('https://'));
  expect(local).toContain('./main.ts');
  for (const path of local) expect(existsSync(resolve(dir, path)), path).toBe(true);
});

test('no remote or inline scripts', () => {
  expect(values('script', 'src')).toEqual(['./main.ts']);
});

test('the page shows the keys Chrome assigned, and only links with an address', async () => {
  document.body.replaceChildren(...parse().querySelectorAll('main, footer'));
  const keys = () => [...document.querySelectorAll('[data-command]')].map((el) => el.textContent);
  let assigned = { save: '⌥S', find: '' };
  const create = vi.fn();
  const getAll = async () => Object.entries({ _execute_action: '', ...assigned }).map(([name, shortcut]) => ({ name, shortcut }));
  vi.stubGlobal('browser', { commands: { getAll }, tabs: { create } });
  await import('../entrypoints/welcome/main');
  expect(keys()).toEqual(['⌥S', 'Pick a key']);

  document.querySelector<HTMLElement>('[data-command="find"]')!.click();
  expect(create.mock.calls).toEqual([[{ url: 'chrome://extensions/shortcuts' }]]);
  assigned = { save: '⌥S', find: '⌥L' };
  window.dispatchEvent(new Event('focus'));
  await vi.waitFor(() => expect(keys()).toEqual(['⌥S', '⌥L']));

  const shown = [...document.querySelectorAll('[data-link]:not([hidden])')].map((el) => el.getAttribute('href'));
  expect(shown.sort()).toEqual(Object.values(welcomeConfig.links).filter(Boolean).sort());
});

test('the link shows the city in the same colors in light and dark', () => {
  const themes = [...readFileSync(resolve(dir, 'city.svg'), 'utf8').matchAll(/:root \{([^}]*)\}/g)];
  const undone = values('feColorMatrix', 'values').map((matrix, i) => {
    const m = matrix.trim().split(/\s+/).map(Number);
    return [...themes[i]![1]!.matchAll(/--(\w+): #(\w{6})/g)].flatMap(([, name, hex]) => {
      const rgb = [0, 2, 4].map((at) => parseInt(hex!.slice(at, at + 2), 16) / 255);
      const color = [0, 5, 10].map((r) => 255 * (m[r]! * rgb[0]! + m[r + 1]! * rgb[1]! + m[r + 2]! * rgb[2]! + m[r + 4]!));
      // The hearts are brighter on paper than the matrix would have them.
      return name === 'red' ? [] : [{ name, color }];
    });
  });
  const [light, dark] = undone;
  expect(light!.map((c) => c.name)).toEqual(dark!.map((c) => c.name));
  light!.forEach(({ name, color }, i) =>
    color.forEach((channel, k) => expect(Math.abs(channel - dark![i]!.color[k]!), name).toBeLessThan(3)),
  );
  expect(light!.find((c) => c.name === 'road')!.color.map(Math.round)).toEqual([251, 217, 113]);
});
