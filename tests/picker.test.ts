// @vitest-environment happy-dom
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Event as Sent, Row, State } from '../lib/machine';
import { search } from '../lib/search';
import type { Failure, List, ListKey } from '../lib/types';
import { createPicker } from '../lib/ui/picker';

// The shadow root is closed, so the tests catch it as it is made.
let root: ShadowRoot;
const attachShadow = Element.prototype.attachShadow;
beforeEach(() => {
  vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init) {
    expect(init.mode).toBe('closed');
    return (root = attachShadow.call(this, init));
  });
});

const alive = new Set<() => void>();
const closeAll = () => alive.forEach((close) => close());
afterEach(() => {
  closeAll();
  vi.restoreAllMocks();
});

function open(state: State) {
  const sent: Sent[] = [];
  const picker = createPicker((event) => sent.push(event));
  const shadow = root;
  const close = () => {
    // A browser does this by itself; happy-dom breaks when a focused element is removed.
    (shadow.activeElement as HTMLElement | null)?.blur();
    picker.destroy();
    alive.delete(close);
  };
  alive.add(close);
  picker.render(state);
  return { picker, close, sent, shadow, $: <T extends HTMLElement = HTMLElement>(css: string) => shadow.querySelector<T>(css)! };
}

const FAILURES: readonly Failure[] = ['signed-out', 'offline', 'rate-limited', 'refused', 'changed'];
const failure = fc.constantFrom(...FAILURES);
const word = fc.constantFrom('Paris', 'Café', 'טיול', 'קפה', 'مطاعم', '東京', 'Straße', 'a', '🍜', '<b>x</b>', '&amp;');
const listArb = (i: number): fc.Arbitrary<List> =>
  fc.record({
    key: fc.constant(`key${i}` as ListKey),
    name: fc.oneof(fc.array(word, { minLength: 1, maxLength: 4 }).map((words) => words.join(' ')), fc.string({ unit: 'grapheme' })),
    count: fc.option(fc.nat(2000)),
    kind: fc.constantFrom('favorites', 'want-to-go', 'travel-plans', 'saved-places', 'starred', 'own'),
    emoji: fc.option(fc.constantFrom('🍜', '🏕️')),
    shared: fc.boolean(),
    url: fc.constant(`https://www.google.com/maps/placelists/list/${i}`),
  });
const rowArb: fc.Arbitrary<Row> = fc.record({
  server: fc.boolean(), want: fc.boolean(), writing: fc.option(fc.boolean()), failed: fc.option(failure),
  touched: fc.nat(5), original: fc.boolean(), ours: fc.boolean(),
});

const stateArb = (pool: readonly List[]): fc.Arbitrary<State> =>
  fc.record({
    save: fc.boolean(),
    place: fc.string(),
    load: fc.oneof(
      fc.constantFrom({ tag: 'loading' } as const, { tag: 'ready' } as const),
      failure.map((why) => ({ tag: 'failed', why }) as const),
    ),
    lists: fc.shuffledSubarray([...pool]),
    rows: fc.array(rowArb, { minLength: pool.length, maxLength: pool.length }),
    query: fc.oneof(fc.constant(''), word, fc.string()),
    pick: fc.option(fc.nat()),
    confirm: fc.option(fc.nat(), { freq: 1 }),
    undo: fc.array(fc.record({ at: fc.nat(), to: fc.boolean(), seen: fc.boolean() }), { maxLength: 3 }),
    compose: fc.option(fc.record({ name: fc.string({ maxLength: 40 }), busy: fc.boolean(), failed: fc.option(failure) })),
  }).map(({ save, place, load, lists, rows, query, pick, confirm, undo, compose }) => {
    const map = new Map(lists.map((list, i) => [list.key, rows[i]!]));
    const visible = search(lists, (key) => map.get(key)!.original, query);
    const at = <T>(items: readonly T[], n: number | null) => (n === null ? undefined : items[n % items.length]);
    return {
      mode: save ? { tag: 'save', place: { fid: '0x1:0x2', lat: '1', lng: '2', name: place } } : { tag: 'find' },
      open: true, load, seq: 1, lists, rows: map, query,
      cursor: at(visible, pick)?.list.key ?? null,
      confirm: (save && at(lists, confirm)?.key) || null,
      undo: save && lists.length ? undo.map(({ at: n, ...u }) => ({ key: at(lists, n)!.key, ...u })) : [],
      compose: save ? compose : null,
    };
  });
const history = fc.tuple(...Array.from({ length: 7 }, (_, i) => listArb(i)))
  .chain((pool) => fc.array(stateArb(pool), { minLength: 1, maxLength: 8 }));

const snapshot = (shadow: ShadowRoot) => ({
  html: shadow.innerHTML,
  values: [...shadow.querySelectorAll('input')].map((input) => input.value),
  focus: shadow.activeElement?.getAttribute('aria-label') ?? shadow.activeElement?.textContent,
});

describe('render', () => {
  test('any history of states ends in exactly what a fresh picker shows for the last one', () => {
    fc.assert(fc.property(history, (states) => {
      const { picker, close, shadow } = open(states[0]!);
      states.slice(1).forEach((state) => picker.render(state));
      const old = snapshot(shadow);
      close();
      expect(old).toEqual(snapshot(open(states.at(-1)!).shadow));
    }).afterEach(closeAll), { numRuns: 300 });
  });

  test('every row has the right name, marks and state, in search order', () => {
    fc.assert(fc.property(history, (states) => {
      const { picker, shadow, $ } = open(states[0]!);
      for (const state of states) {
        picker.render(state);
        const matches = search(state.lists, (key) => state.rows.get(key)!.original, state.query);
        const nodes = [...shadow.querySelectorAll('[role=option]')];
        expect(nodes.map((node) => node.id)).toEqual(matches.map(({ list }) => `list-${list.key}`));
        matches.forEach(({ list, marks }, i) => {
          const node = nodes[i]!;
          const row = state.rows.get(list.key)!;
          const isCursor = state.cursor === list.key;
          const sub = node.querySelector('.sub')!.textContent!;
          expect(node.querySelector('.name')!.textContent).toBe(list.name);
          expect([...node.querySelectorAll('mark')].map((mark) => mark.textContent))
            .toEqual(marks.map(([start, end]) => list.name.slice(start, end)));
          expect(node.getAttribute('aria-selected')).toBe(String(state.mode.tag === 'save' ? row.want : isCursor));
          expect(node.getAttribute('aria-busy')).toBe(String(row.writing !== null));
          expect(node.classList.contains('cursor')).toBe(isCursor);
          expect(node.querySelector('.state')!.textContent).toBe(
            state.confirm === list.key ? 'Remove?'
              : row.writing !== null ? (row.want ? 'Saving…' : 'Removing…')
              : row.want ? 'Saved' : '');
          if (row.failed && row.writing === null) expect(sub).toMatch(/^Couldn't .+: .+\. Click to try again\.$/);
          else expect(sub.startsWith(list.shared ? 'Shared' : 'Private')).toBe(true);
        });
        const unseen = state.lists.filter(({ key }) => !matches.some(({ list }) => list.key === key));
        for (const { key, name } of unseen) {
          const { failed, writing } = state.rows.get(key)!;
          if (failed && writing === null) expect($('.missed').textContent).toContain(`\u2068${name}\u2069: `);
        }
        if (!unseen.length) expect($('.missed').textContent).toBe('');
        expect($('[role=combobox]').getAttribute('aria-activedescendant')).toBe(state.cursor ? `list-${state.cursor}` : '');
      }
    }).afterEach(closeAll), { numRuns: 200 });
  });
});

const list = (name: string, more: Partial<List> = {}): List =>
  ({ key: name as ListKey, name, count: 6, kind: 'own', emoji: null, shared: false, url: '', ...more });
const row = (member: boolean, more: Partial<Row> = {}): Row =>
  ({ server: member, want: member, writing: null, failed: null, touched: 0, original: member, ours: false, ...more });
const cafes = list('Cafes');
const parks = list('Parks');
const base: State = {
  mode: { tag: 'save', place: { fid: '0x1:0x2', lat: '1', lng: '2', name: 'Lantern Street Books' } },
  open: true, load: { tag: 'ready' }, seq: 1, lists: [cafes, parks],
  rows: new Map([[cafes.key, row(true)], [parks.key, row(false)]]),
  query: '', cursor: parks.key, confirm: null, undo: [], compose: null,
};
const asking: State = { ...base, confirm: cafes.key };
const composing: State = { ...base, compose: { name: 'Trips', busy: false, failed: null } };
const undoable: State = { ...base, undo: [{ key: cafes.key, to: false, seen: false }] };

/** A button the user can see: not in a hidden part. */
const visibleButton = (shadow: ShadowRoot, label: string) =>
  [...shadow.querySelectorAll('button')].find((b) => b.textContent === label && !b.closest('[hidden]'))!;

describe('what the user is told', () => {
  test('the count moves with our own change to the list', () => {
    const { shadow } = open({ ...base, rows: new Map([[cafes.key, row(true, { want: false })], [parks.key, row(false, { want: true })]]) });
    expect([...shadow.querySelectorAll('.sub')].map((sub) => sub.textContent)).toEqual(['Private · 5 places', 'Private · 7 places']);
  });

  test('removing warns about the note', () => {
    expect(open(asking).$('[role=alertdialog]').textContent).toMatch(/Remove this place from .*Cafes.*note.*deleted too/);
  });

  test('changes and failures reach the live region', () => {
    const { picker, $ } = open(undoable);
    expect($('[role=status]').textContent).toBe('2 listsSaved to \u2068Cafes\u2069');
    picker.render({ ...base, rows: new Map(base.rows).set(parks.key, row(false, { failed: 'offline' })) });
    expect($('[role=status]').textContent).toBe("2 listsCouldn't save to \u2068Parks\u2069: Google can't be reached right now.");
    picker.render({ ...composing, compose: { ...composing.compose!, failed: 'refused' } });
    expect($('[role=status]').textContent).toBe("2 listsCouldn't create the list: Google didn't allow it.");
  });
});

describe('pointer', () => {
  test.each<[string, State, Sent]>([
    ['Undo', undoable, { t: 'undo' }],
    ['Remove', asking, { t: 'confirm' }],
    ['Cancel', asking, { t: 'back' }],
    ['Cancel', composing, { t: 'back' }],
    ['Create', composing, { t: 'compose-submit' }],
    ['New list', base, { t: 'compose' }],
    ['Create “\u2068zoo\u2069”', { ...base, query: 'zoo', cursor: null }, { t: 'compose' }],
    ['Try again', { ...base, load: { tag: 'failed', why: 'offline' } }, { t: 'reload' }],
  ])('%s', (label, state, event) => {
    const { shadow, sent } = open(state);
    visibleButton(shadow, label).click();
    expect(sent).toEqual([event]);
  });

  test('a row, plain and with Ctrl or ⌘', () => {
    const { shadow, sent } = open(base);
    const node = shadow.getElementById('list-Parks')!;
    for (const init of [{}, { ctrlKey: true }, { metaKey: true }]) node.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));
    expect(sent).toEqual([false, true, true].map((newTab) => ({ t: 'activate', key: 'Parks', newTab })));
  });

  test('the second half of a double click does nothing, except on Undo', () => {
    const { shadow, sent } = open(undoable);
    const twice = (node: Element) => [1, 2].forEach((detail) => node.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));
    twice(shadow.getElementById('list-Parks')!);
    twice(visibleButton(shadow, 'Undo'));
    expect(sent.map((event) => event.t)).toEqual(['activate', 'undo', 'undo']);
  });

  test('outside closes, unless the press began inside', () => {
    const { $, sent } = open(base);
    const press = (from: Element, to: Element) => {
      from.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      to.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    };
    press($('input'), $('dialog'));
    press($('h2'), $('h2'));
    expect(sent).toEqual([]);
    press($('dialog'), $('dialog'));
    expect(sent).toEqual([{ t: 'close' }]);
  });
});

describe('typing', () => {
  test('sends what each field holds', () => {
    const { shadow, sent } = open(composing);
    const [query, name] = shadow.querySelectorAll('input');
    for (const [input, value] of [[query!, 'par'], [name!, 'Trips 2']] as const) {
      input.value = value;
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    }
    expect(sent).toEqual([{ t: 'query', text: 'par' }, { t: 'compose-name', text: 'Trips 2' }]);
  });

  test('a render leaves the caret and the scroll position alone', () => {
    const { picker, $ } = open({ ...base, query: 'ar' });
    const query = $<HTMLInputElement>('input');
    query.setSelectionRange(1, 1);
    $('.list').scrollTop = 40;
    picker.render({ ...base, query: 'ar', load: { tag: 'loading' } });
    expect([query.selectionStart, $('.list').scrollTop]).toEqual([1, 40]);
  });
});

describe('keys', () => {
  const press = (shadow: ShadowRoot, key: string, init: KeyboardEventInit = {}, type = 'keydown') => {
    const event = new KeyboardEvent(type, { key, code: key, bubbles: true, composed: true, cancelable: true, ...init });
    (shadow.activeElement ?? document.body).dispatchEvent(event);
    return event;
  };

  test.each<[string, KeyboardEventInit, State, Sent | null]>([
    ['ArrowDown', {}, base, { t: 'move', by: 1 }],
    ['ArrowUp', {}, base, { t: 'move', by: -1 }],
    ['PageDown', {}, base, { t: 'move', by: 7 }],
    ['PageUp', {}, base, { t: 'move', by: -7 }],
    ['ArrowDown', { shiftKey: true }, base, null],
    ['ArrowDown', {}, asking, { t: 'move', by: 1 }],
    ['ArrowDown', {}, composing, null],
    ['Enter', {}, base, { t: 'activate', newTab: false }],
    ['Enter', { ctrlKey: true }, base, { t: 'activate', newTab: true }],
    ['Enter', { metaKey: true }, base, { t: 'activate', newTab: true }],
    ['Enter', { isComposing: true }, base, null],
    ['Enter', { repeat: true }, base, null],
    ['Enter', {}, asking, null],
    ['Enter', {}, composing, { t: 'compose-submit' }],
    ['Enter', { isComposing: true }, composing, null],
    ['Escape', {}, base, { t: 'back' }],
    ['Escape', {}, asking, { t: 'back' }],
    ['Escape', {}, composing, { t: 'back' }],
    ['Escape', { isComposing: true }, base, null],
    ['z', { ctrlKey: true }, undoable, { t: 'undo' }],
    ['z', { metaKey: true }, undoable, { t: 'undo' }],
    ['z', { metaKey: true, shiftKey: true }, undoable, null],
    ['z', { metaKey: true }, { ...undoable, query: 'a' }, null],
    ['z', { metaKey: true }, { ...undoable, compose: composing.compose }, null],
    ['z', {}, undoable, null],
  ])('%s %o', (key, init, state, event) => {
    const { shadow, sent } = open(state);
    press(shadow, key, init);
    expect(sent).toEqual(event ? [event] : []);
  });

  test('typing while a button has focus goes to the search field', () => {
    const { shadow, $ } = open(asking);
    expect(shadow.activeElement?.textContent).toBe('Cancel');
    press(shadow, 'p');
    expect(shadow.activeElement).toBe($('[role=combobox]'));
  });

  test('none reaches the page, not even the release of the one that closed the picker', () => {
    const heard: string[] = [];
    const listen = (e: globalThis.Event) => heard.push(`${e.type} ${(e as KeyboardEvent).key}`);
    const stop = new AbortController();
    for (const type of ['keydown', 'keypress', 'keyup']) {
      for (const capture of [true, false]) document.addEventListener(type, listen, { capture, signal: stop.signal });
    }
    const { picker, shadow } = open(base);
    for (const key of ['f', 'Enter', 'Escape', 'ArrowDown']) {
      for (const type of ['keydown', 'keypress', 'keyup']) press(shadow, key, {}, type);
    }
    press(shadow, 'Escape');
    picker.destroy();
    expect(press(shadow, 'Escape', { repeat: true }).defaultPrevented).toBe(true);
    press(shadow, 'Escape', {}, 'keyup');
    expect(heard).toEqual([]);
    press(shadow, 'x');
    expect(heard).toEqual(['keydown x', 'keydown x']);
    stop.abort();
  });
});
