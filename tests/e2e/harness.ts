/// <reference types="node" />
// Runs the built extension in a real Chromium on https://www.google.com/maps, which is tests/fake-google.ts:
// every host name leads to a server on this machine, and each scenario ends by proving that nothing else was reached.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type CDPSession, type Page, type Worker } from 'playwright';
import { calm, FakeGoogle, nameIn, type Options } from '../fake-google';

const run = mkdtempSync(join(tmpdir(), 'list-search-e2e-'));
process.on('exit', () => rmSync(run, { recursive: true, force: true }));
const extension = join(run, 'extension');
cpSync('.output/chrome-mv3', extension, { recursive: true });
const [key, cert] = [join(run, 'key.pem'), join(run, 'cert.pem')];
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=fake', '-keyout', key, '-out', cert], { stdio: 'ignore' });
const tls = { key: readFileSync(key), cert: readFileSync(cert) };
let profiles = 0;

/** What the fake pages show. `links` change the URL the way Maps does, without a reload. */
const content = (links: Readonly<Record<string, string>>) => `
<style>
  body { margin: 0; height: 100vh; background: #d5e8d4 linear-gradient(115deg, #0000 48%, #fff 48% 50%, #0000 50%); font: 14px Roboto, Arial, sans-serif }
  #panel { width: 376px; height: 100%; padding: 16px; background: #fff; box-shadow: 0 0 6px #0005 }
  #panel a { display: block; margin: 12px 0 }
</style>
<div id="panel">
  <h1></h1>
  <button id="save" jslog="13535; track:click;"><span>Save</span></button>
  <div id="menu" role="menu" hidden>Google's own menu</div>
  ${Object.entries(links).map(([name, url]) => `<a href="${url}">${name}</a>`).join('')}
</div>
<script>
  const heard = [];
  for (const type of ['keydown', 'keypress', 'keyup']) document.addEventListener(type, (e) => heard.push(type + ' ' + e.key));
  const draw = () => { document.querySelector('h1').textContent = decodeURIComponent(location.pathname.split('/place/')[1]?.split('/')[0] ?? 'Maps').replaceAll('+', ' '); };
  addEventListener('popstate', draw);
  draw();
  document.addEventListener('click', (e) => {
    if (e.target.closest('#save')) document.querySelector('#menu').hidden = false;
    if (!e.target.closest('a')) return;
    e.preventDefault();
    history.pushState(null, '', e.target.href);
    draw();
  });
</script>`;

// These run in the page, on our closed shadow roots. No inner function may have a name: tsx would add a helper the page lacks.
const read = function (this: ShadowRoot): string {
  return [...this.querySelectorAll<HTMLElement>('[role=status], h2, p, input, button, .row, .list[aria-busy=true], .field > span')]
    .filter((e) => (e.checkVisibility() && !e.closest('.sr') && (e.textContent || e instanceof HTMLInputElement)) || e.matches('.list'))
    .map((e) => {
      if (e.matches('.list')) return ' … asking Google for the lists';
      if (e instanceof HTMLInputElement) return `[${e.placeholder}: ${e.value}${this.activeElement === e ? '|' : ''}]`;
      if (e.matches('button')) return `(${e.textContent})`;
      if (e.matches('[role=status]')) return `TOAST ${e.textContent}`;
      if (!e.matches('.row')) return e.textContent;
      const marks = `${e.matches('.cursor') ? '>' : ' '}${e.ariaBusy === 'true' ? '…' : e.matches('.saved') ? '✓' : '-'}`;
      return `${marks} ${[...e.querySelectorAll('.name, .sub, .state')].map((part) => part.textContent).filter(Boolean).join(' · ')}`;
    })
    .join('\n').replace(/[\u2068\u2069]/g, '');
};
const locate = function (this: ShadowRoot, label: string): { x: number; y: number } | null {
  const target = [...this.querySelectorAll('.row, button')].find((e) =>
    e.checkVisibility() && (e.querySelector('.name') ?? e).textContent.replace(/[\u2068\u2069]/g, '') === label);
  target?.scrollIntoView({ block: 'nearest' });
  const box = target?.getBoundingClientRect();
  const at = box && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  return at && target!.contains(this.elementFromPoint(at.x, at.y)) ? at : null;
};

/** Shows or hides the element that says `text`, and returns both ends of each of its lines. */
const cover = function (this: ShadowRoot, text: string, hidden: boolean) {
  const says = [...this.querySelectorAll<HTMLElement>('*')].findLast((e) => e.textContent.replace(/[\u2068\u2069]/g, '').includes(text) && e.checkVisibility() && !e.closest('.sr'));
  if (!says) return null;
  says.style.visibility = hidden ? 'hidden' : '';
  const range = document.createRange();
  range.selectNodeContents(says);
  return [...range.getClientRects()].flatMap(({ left, right, y, height }) => [left, right - 40].map((x) => ({ x, y, width: 40, height })));
};

export class Stage {
  /** Who answers the requests to Google. */
  answer = (url: string) => this.google.handle(url);

  constructor(
    readonly google: FakeGoogle,
    readonly page: Page,
    readonly welcome: Page,
    readonly worker: Worker,
    /** Every request to Google, in order. */
    readonly asked: readonly URL[],
    readonly cdp: CDPSession,
  ) {}

  /** Asks each closed shadow root under <html>: the picker's and the toast's. */
  async #ask<T>(question: (this: ShadowRoot, ...args: never[]) => T, ...args: unknown[]): Promise<T[]> {
    const { result } = await this.cdp.send('Runtime.evaluate', { expression: 'document.documentElement' });
    const { node } = await this.cdp.send('DOM.describeNode', { objectId: result.objectId!, depth: 1, pierce: true });
    return Promise.all((node.children ?? []).flatMap((child) => child.shadowRoots ?? []).map(async ({ backendNodeId }) => {
      const { object } = await this.cdp.send('DOM.resolveNode', { backendNodeId });
      const answer = await this.cdp.send('Runtime.callFunctionOn', {
        objectId: object.objectId!, functionDeclaration: question.toString(), arguments: args.map((value) => ({ value })), returnByValue: true,
      });
      assert.equal(answer.exceptionDetails, undefined);
      return answer.result.value as T;
    }));
  }

  /** What our extension shows, as text: `>` is the cursor, `✓` saved, `…` busy, `|` the focused field. */
  screen = async (): Promise<string> => (await this.#ask(read)).join('\n');

  async until(what: string, holds: () => Promise<unknown>, limit = 6000): Promise<void> {
    for (const end = Date.now() + limit; !(await holds()); await new Promise((next) => setTimeout(next, 20))) {
      assert.ok(Date.now() < end, `waited ${limit / 1000} s: ${what}`);
    }
  }
  async see(...texts: string[]): Promise<void> {
    for (const text of texts) await this.until(`"${text}" on screen`, async () => (await this.screen()).includes(text));
  }
  /** Whether all of `text` can really be seen, and is not behind something: hiding it must change the picture. */
  async paints(text: string): Promise<boolean> {
    await this.page.waitForTimeout(200); // the picker fades in
    const shoot = async (hidden: boolean) => {
      const clips = (await this.#ask(cover, text, hidden)).find(Boolean) ?? [];
      const shots: string[] = [];
      for (const clip of clips) shots.push((await this.page.screenshot({ clip })).toString('base64'));
      return shots;
    };
    const [shown, hidden] = [await shoot(false), await shoot(true)];
    await this.#ask(cover, text, false);
    return shown.length > 0 && shown.every((shot, i) => shot !== hidden[i]);
  }
  shut = () => this.until('the picker is shut', async () => !(await this.screen()).includes('[Search your lists'));

  /** The settled picker shows a check on exactly the lists in which Google holds the place, and those are `names`. */
  async truth(fid: string, ...names: string[]): Promise<void> {
    await this.until('nothing is busy', async () => /^[> ][✓-] /m.test(await this.screen()) && !/^.… /m.test(await this.screen()));
    const saved = [...(await this.screen()).matchAll(/^[> ]✓ (.*?) · /gm)].map(([, name]) => name).sort();
    const held = this.google.lists.filter(({ id }) => this.google.has(id, fid)).map((l) => nameIn(l, this.google.language)).sort();
    assert.deepEqual({ saved, held }, { saved: names.sort(), held: names }, 'lists checked in the picker, and lists in which Google holds the place');
  }

  /** Puts the pointer on a row or a button. */
  async point(label: string): Promise<{ x: number; y: number }> {
    let spot: { x: number; y: number } | null | undefined;
    await this.until(`"${label}" can be clicked`, async () => (spot = (await this.#ask(locate, label)).find(Boolean)));
    await this.page.mouse.move(spot!.x, spot!.y);
    return spot!;
  }
  async click(label: string, clickCount = 1): Promise<void> {
    const { x, y } = await this.point(label);
    await this.page.mouse.click(x, y, { clickCount });
  }
  key = (name: string) => this.page.keyboard.press(name);
  /** Replaces what is in the field. */
  async type(text: string): Promise<void> {
    await this.key('ControlOrMeta+A');
    await this.key('Backspace');
    await this.page.keyboard.type(text);
  }
  pressSave = () => this.page.click('#save');
  /** Clicks a link on Google's page. */
  go = (name: string) => this.page.click(`a:text-is("${name}")`);
  googleMenu = () => this.page.isVisible('#menu');
  /** The keys that Google's page got to see. */
  heard = () => this.page.evaluate<string[]>('heard');

  /** What Chrome does for a keyboard command or a click on the toolbar icon, which Playwright cannot press. */
  async command(name: 'save' | 'find' | 'icon'): Promise<void> {
    const event = name === 'icon' ? 'chrome.action.onClicked.dispatch(tab)' : `chrome.commands.onCommand.dispatch('${name}', tab)`;
    await this.page.bringToFront();
    await this.worker.evaluate(`chrome.tabs.query({ active: true }).then(([tab]) => { ${event}; })`);
  }

  /** Saves a screenshot in $E2E_SHOTS, if that is set. */
  async shot(name: string): Promise<void> {
    if (!process.env.E2E_SHOTS) return;
    await this.page.waitForTimeout(200); // the picker fades in
    await this.page.screenshot({ path: join(process.env.E2E_SHOTS, `${name}.png`) });
  }
}

/** Opens `url` in a new browser with a fresh profile, lets `play` use it, and checks what every scenario must leave behind. */
export async function stage(url: string, links: Readonly<Record<string, string>>, options: Options, play: (stage: Stage) => Promise<void>): Promise<void> {
  const google = Object.assign(new FakeGoogle(options), { usual: { ...calm, delay: 60 }, content: content(links) });
  const asked: URL[] = [];
  const strays: string[] = [];
  let s: Stage | undefined;
  const server = createServer(tls, (request, response) => void (async () => {
    const target = new URL(request.url!, `https://${request.headers.host}`);
    // 'none' is Chrome's own doing, such as asking its autofill service about our search field.
    if (target.host !== 'www.google.com' && request.headers['sec-fetch-site'] !== 'none') strays.push(target.href);
    if (target.host !== 'www.google.com' || target.pathname === '/favicon.ico') return response.writeHead(404).end();
    if (target.pathname.startsWith('/sorry/')) return response.end('unusual traffic');
    asked.push(target);
    const reply = await (s ? s.answer(target.href) : google.handle(target.href));
    // The connection breaks after the first byte. Before it, Chrome itself would send the request again.
    if (!reply) return response.writeHead(200, { 'content-length': 9 }).write('x', () => response.destroy());
    return response.writeHead(reply.status, { 'content-type': `${reply.type}; charset=utf-8`, ...(reply.location && { location: reply.location }) }).end(reply.body);
  })());
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const here = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const profile = join(run, String(++profiles));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    viewport: { width: 1280, height: 800 },
    // The welcome page's map is dragged by a scrollbar, and Playwright would hide those.
    ignoreDefaultArgs: ['--hide-scrollbars'],
    args: [
      `--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
      `--host-resolver-rules=MAP * ${here}, EXCLUDE 127.0.0.1`, '--ignore-certificate-errors', '--no-proxy-server',
      `--log-net-log=${profile}.json`,
    ],
  });
  try {
    const page = context.pages()[0]!;
    // Chrome opens this by itself after an install, and it takes the focus.
    const welcome = context.pages()[1] ?? (await context.waitForEvent('page'));
    await welcome.waitForURL(/^chrome-extension:.*\/welcome\.html$/);
    const errors: string[] = [];
    page.on('console', (message) => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(message.text()); });
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto(url);
    await page.bringToFront();
    s = new Stage(google, page, welcome, context.serviceWorkers()[0]!, asked, await context.newCDPSession(page));
    try {
      await play(s);
      assert.deepEqual(google.violations, [], 'requests that Google would never get from its own page');
      assert.deepEqual(strays, [], 'requests to anyone but Google Maps');
      assert.deepEqual(errors, [], 'errors in the console');
    } catch (error) {
      await s.shot(`failed-${profile.split('/').at(-1)}`).catch(() => {});
      const { message, stack = '' } = error as Error;
      const where = stack.split('\n').filter((line) => line.includes('scenarios.ts')).join('\n');
      const shown = (await s.screen().catch(String)) || '(nothing)';
      const text = `${message}\n${where}\n--- our screen at ${page.url()}\n${shown}\n--- requests\n${google.log.join(', ')}\n${google.violations.join('\n')}`;
      throw Object.assign(new Error(text), { stack: text });
    }
  } finally {
    await context.close();
    server.closeAllConnections();
    server.close();
  }
  assertLocal(`${profile}.json`, here);
}

/** Reads Chrome's own log of every socket and lookup. */
function assertLocal(log: string, here: string): void {
  const { constants, events } = JSON.parse(readFileSync(log, 'utf8')) as {
    constants: { logEventTypes: Record<string, number> };
    events: { type: number; params?: { address?: string } }[];
  };
  const of = (name: string) => {
    const type = constants.logEventTypes[name];
    assert.ok(type !== undefined, `Chrome no longer logs ${name}`);
    return events.filter((e) => e.type === type);
  };
  const reached = new Set(of('TCP_CONNECT_ATTEMPT').flatMap((e) => e.params?.address ?? []));
  assert.deepEqual([...reached], [here], 'addresses that Chrome connected to');
  // Chrome points a UDP socket at a Google address to see whether IPv6 has a route. Only bytes sent would leave this machine.
  for (const name of ['UDP_BYTES_SENT', 'HOST_RESOLVER_SYSTEM_TASK', 'DNS_TRANSACTION']) assert.deepEqual(of(name), [], name);
}
