// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.google.com/maps/" }
import { MatchPattern } from 'wxt/utils/match-patterns';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Event as PickerEvent, Mode } from '../lib/machine';
import type { Deps, Session } from '../lib/run';

type Listener = (...args: any[]) => unknown;
const channel = () => {
  const listeners: Listener[] = [];
  return { listeners, addListener: (l: Listener) => void listeners.push(l), fire: (...args: unknown[]) => listeners.map((l) => l(...args)) };
};
const fake = vi.hoisted(() => {
  const browser = { runtime: { id: 'ext' as string | undefined } } as any;
  Object.assign(globalThis, {
    browser,
    defineBackground: (main: unknown) => main,
    defineContentScript: (definition: unknown) => definition,
  });
  return browser;
});
const page = vi.hoisted(() => ({ take: (() => false) as () => boolean, signal: null as AbortSignal | null, button: true }));
vi.mock('../lib/page', () => ({
  placeFromUrl: (url: string) => {
    const name = /\/place\/(\w+)/.exec(url)?.[1];
    return name ? { fid: name, lat: '0', lng: '0', name } : null;
  },
  onSavePress: (_target: Window, take: () => boolean, signal: AbortSignal) => Object.assign(page, { take, signal }),
  openGoogleMenu: () => page.button,
}));
vi.mock('../lib/maps/api', () => ({ createMapsApi: () => ({}) }));
vi.mock('../lib/ui/picker', () => ({ createPicker: () => ({}) }));
const started = vi.hoisted(() => [] as { mode: Mode; deps: Deps; session: Session; sent: PickerEvent[] }[]);
const changing = vi.hoisted(() => ({ now: false }));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock('../lib/ui/toast', () => ({ toast: (text: string) => toasts.push(text) }));
vi.mock('../lib/run', () => ({
  isChanging: () => changing.now,
  start: (mode: Mode, deps: Deps) => {
    let open = true;
    const sent: PickerEvent[] = [];
    const send = (event: PickerEvent) => {
      sent.push(event);
      if (event.t === 'close') open = false;
    };
    const session = { send, get open() { return open; } };
    started.push({ mode, deps, session, sent });
    return session;
  },
}));

/** The part of WXT's ContentScriptContext we use: reading `isValid` is what notices an update. */
class Context extends AbortController {
  get isValid() {
    if (fake.runtime.id === undefined) this.abort();
    return !this.signal.aborted;
  }
  onInvalidated(callback: () => void) {
    this.signal.addEventListener('abort', callback);
  }
  addEventListener(target: EventTarget, type: string, handler: () => void) {
    target.addEventListener(type, handler, { signal: this.signal });
  }
}
const content = (await import('../entrypoints/content')).default as unknown as {
  matches: string[];
  runAt: string;
  main(ctx: Context): void;
};
const background = (await import('../entrypoints/background')).default as unknown as () => void;

beforeEach(() => {
  started.length = toasts.length = 0;
  Object.assign(fake, {
    runtime: { id: 'ext', onMessage: channel(), onInstalled: channel(), getURL: (path: string) => `chrome-extension://ext${path}` },
    action: { onClicked: channel() },
    commands: { onCommand: channel() },
    tabs: { create: vi.fn(async () => ({})), sendMessage: vi.fn(async () => undefined) },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('content', () => {
  const navigation = new EventTarget();
  const go = (path: string) => {
    history.pushState(null, '', `/maps/${path}`);
    navigation.dispatchEvent(new Event('currententrychange'));
  };
  const message = (t: string) => fake.runtime.onMessage.fire({ t });
  const modes = () => started.map(({ mode }) => (mode.tag === 'save' ? `save ${mode.place.fid}` : 'find'));
  const open = () => started.filter(({ session }) => session.open).length;
  let ctx: Context;

  beforeEach(() => {
    vi.stubGlobal('navigation', navigation);
    history.replaceState(null, '', '/maps/place/A');
    ctx = new Context();
    content.main(ctx);
  });
  afterEach(() => ctx.abort());

  test.each([
    ['maps', true],
    ['maps?q=ferry+building', true],
    ['maps/@1,2,3z', true],
    ['maps/u/1/place/A', true],
    ['', false],
    ['search?q=maps', false],
  ])('google.com/%s: runs %s', (path, runs) => {
    const matches = content.matches as string[];
    expect(matches.some((pattern) => new MatchPattern(pattern).includes(`https://www.google.com/${path}`))).toBe(runs);
  });

  test('Save press opens the picker for the place shown, and is left to Google when there is none', () => {
    expect(page.take()).toBe(true);
    expect(modes()).toEqual(['save A']);
    started[0]!.session.send({ t: 'close' });
    go('@1,2,3z');
    expect(page.take()).toBe(false);
    expect(modes()).toEqual(['save A']);
  });

  test.each([
    ['save', 'place/A', 'save A'],
    ['save', '@1,2,3z', 'find'],
    ['find', 'place/A', 'find'],
    ['find', '@1,2,3z', 'find'],
  ])('message %s on %s opens %s', (t, path, mode) => {
    go(path);
    message(t);
    expect(modes()).toEqual([mode]);
  });

  test('a place page we cannot read, such as a dropped pin, gets a message and not the list finder', () => {
    go('place/?');
    message('save');
    expect(started).toHaveLength(0);
    expect(toasts).toEqual([expect.stringMatching(/dropped pin/)]);
  });

  test.each([true, false])('leaving with a change under way (%s) asks first', (now) => {
    changing.now = now;
    const leave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(now);
    changing.now = false;
  });

  test('repeating a request does nothing, and a different one replaces the picker', () => {
    page.take();
    expect(page.take()).toBe(true);
    message('save');
    expect(modes()).toEqual(['save A']);
    message('find');
    message('find');
    expect(modes()).toEqual(['save A', 'find']);
    expect(open()).toBe(1);
    expect(started[0]!.sent).toEqual([{ t: 'close' }]);
  });

  test('a request for another place never reuses the old picker, even before the navigation event', () => {
    page.take();
    history.replaceState(null, '', '/maps/place/B');
    page.take();
    expect(modes()).toEqual(['save A', 'save B']);
    expect(open()).toBe(1);
  });

  test('a closed picker can be opened again for the same place', () => {
    page.take();
    started[0]!.session.send({ t: 'close' });
    page.take();
    expect(modes()).toEqual(['save A', 'save A']);
  });

  test('panning keeps the picker, moving to another place closes it', () => {
    page.take();
    go('place/A/@5,6,7z');
    expect(open()).toBe(1);
    go('place/B');
    expect(open()).toBe(0);
    go('place/C');
    expect(started[0]!.sent).toEqual([{ t: 'close' }]);
  });

  test('a find picker opened with no place survives the URL settling on one', () => {
    go('');
    message('find');
    go('place/A');
    expect(open()).toBe(1);
  });

  test('an orphaned copy leaves the Save press to Google and aborts its signal', () => {
    page.take();
    fake.runtime.id = undefined;
    expect(page.signal!.aborted).toBe(false);
    expect(page.take()).toBe(false);
    expect(page.signal!.aborted).toBe(true);
    expect(open()).toBe(0);
    message('find');
    expect(started).toHaveLength(1);
  });

  test('a newer copy silences the old one', () => {
    page.take();
    ctx.abort();
    expect(open()).toBe(0);
    message('save');
    expect(started).toHaveLength(1);
  });

  test('a list opens in this tab or a new one', () => {
    page.take();
    const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null);
    const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
    started[0]!.deps.openList('https://example.com/1', true);
    started[0]!.deps.openList('https://example.com/2', false);
    expect(windowOpen.mock.calls).toEqual([['https://example.com/1', '_blank', 'noopener']]);
    expect(assign.mock.calls).toEqual([['https://example.com/2']]);
  });

  test.each([[true, 0], [false, 1]])("Google's menu, with its button on screen: %s", (button, messages) => {
    page.take();
    page.button = button;
    started[0]!.deps.googleMenu();
    expect(toasts).toHaveLength(messages);
  });
});

describe('background', () => {
  const settled = () => new Promise((resolve) => setTimeout(resolve));
  const welcome = [[{ url: 'chrome-extension://ext/welcome.html' }]];
  beforeEach(() => background());

  test('registers every listener before the first await', () => {
    const { action, commands, runtime } = fake;
    expect([action.onClicked, commands.onCommand, runtime.onInstalled].map((c) => c.listeners.length)).toEqual([1, 1, 1]);
  });

  test('the toolbar and both commands message the active tab', async () => {
    fake.action.onClicked.fire({ id: 7 });
    fake.commands.onCommand.fire('save', { id: 8 });
    fake.commands.onCommand.fire('find', { id: 9 });
    await settled();
    expect(fake.tabs.sendMessage.mock.calls).toEqual([[7, { t: 'save' }], [8, { t: 'save' }], [9, { t: 'find' }]]);
    expect(fake.tabs.create).not.toHaveBeenCalled();
  });

  test('a tab with no receiver, or no tab, opens the welcome page', async () => {
    fake.tabs.sendMessage.mockRejectedValue(new Error('Receiving end does not exist.'));
    fake.action.onClicked.fire({ id: 7 });
    await settled();
    expect(fake.tabs.create.mock.calls).toEqual(welcome);
    fake.commands.onCommand.fire('find', undefined);
    await settled();
    expect(fake.tabs.create.mock.calls).toEqual([...welcome, ...welcome]);
  });

  test('only a first install opens the welcome page', () => {
    for (const reason of ['update', 'chrome_update', 'shared_module_update']) fake.runtime.onInstalled.fire({ reason });
    expect(fake.tabs.create).not.toHaveBeenCalled();
    fake.runtime.onInstalled.fire({ reason: 'install' });
    expect(fake.tabs.create.mock.calls).toEqual(welcome);
  });
});

test('toasts: all of them visible, above everything, sealed off, announced, each gone in time', async () => {
  const { toast } = await vi.importActual<typeof import('../lib/ui/toast')>('../lib/ui/toast');
  vi.useFakeTimers();
  const spy = vi.spyOn(Element.prototype, 'attachShadow');
  const calls: string[] = [];
  // happy-dom has no popovers.
  Object.assign(HTMLElement.prototype, { showPopover: () => calls.push('show'), hidePopover: () => calls.push('hide') });
  const hosts = () => [...document.documentElement.children].filter((el) => el.tagName === 'DIV');

  toast('first');
  vi.advanceTimersByTime(4000);
  toast('second');
  expect(hosts()).toHaveLength(1);
  expect(spy.mock.calls).toEqual([[{ mode: 'closed' }]]);
  const status = (spy.mock.results[0]!.value as ShadowRoot).querySelector('[role=status]')!;
  const said = () => [...status.children].map((message) => message.textContent);
  expect(said()).toEqual(['first', 'second']);
  expect(calls).toEqual(['hide', 'show', 'hide', 'show']);
  vi.advanceTimersByTime(4000);
  expect(said()).toEqual(['second']);
  vi.advanceTimersByTime(4000);
  expect(hosts()).toHaveLength(0);
  toast('third');
  expect(hosts()).toHaveLength(1);
  vi.advanceTimersByTime(8000);
  spy.mockRestore();
  vi.useRealTimers();
});
