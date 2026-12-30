import { readdirSync } from 'node:fs';
import fc from 'fast-check';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { createMapsApi } from '../lib/maps/api';
import { MapsError, type List, type ListKey, type MapsApi, type Place, type Snapshot } from '../lib/types';
import {
  calm, FakeGoogle, kindOf, nameIn, OWNER, readPb, STARRED, trueList, unsigned, wire, type Fault, type Plan, type State, type Time,
} from './fake-google';
import created from './fixtures/create.json';
import createitem from './fixtures/createitem.json';
import incomplete from './fixtures/createitem-incomplete-item.json';
import unknownList from './fixtures/createitem-unknown-list.json';
import deleteitem from './fixtures/deleteitem.json';
import refusedToken from './fixtures/error-refused-token.json';
import listGone from './fixtures/getlist-unknown-list.json';
import listWith from './fixtures/getlist-with-place.json';
import listWithout from './fixtures/getlist-without-place.json';
import pageScripts from './fixtures/page-scripts.json';
import savedInTwo from './fixtures/place-saved-in-two.json';
import signedOut from './fixtures/place-signed-out.json';
import unknownPlace from './fixtures/place-unknown.json';
import unsaved from './fixtures/place-unsaved.json';
import urls from './fixtures/urls.json';
import writeaction from './fixtures/writeaction.json';

const LANDMARK = '0x808580668e8f3159:0x6cf7a313d6a53ec7';
const books: Place = { fid: '0x80aa11bb22cc33dd:0xf0e1d2c3b4a59687', lat: '40.1234567', lng: '-75.7654321', name: 'Lantern Street Books' };
const mill: Place = { fid: '0x80bb22cc33dd44ee:0x1a2b3c4d5e6f7081', lat: '-3.10', lng: '170.0', name: 'Old Mill' };

// ---------------------------------------------------------------- time

class Clock implements Time {
  #now = 1_800_000_000_000;
  #timers: { readonly at: number; readonly run: () => void }[] = [];

  now(): number {
    return this.#now;
  }

  after(ms: number, run: () => void): void {
    this.#timers.push({ at: this.#now + ms, run });
  }

  async until(done: () => boolean): Promise<void> {
    for (;;) {
      await new Promise(setImmediate);
      if (done()) return;
      const next = this.#timers.reduce((a, b) => (b.at < a.at ? b : a), { at: Infinity, run: () => {} });
      if (next.at === Infinity) throw new Error('waiting for something that never happens: a request without a timeout?');
      this.#timers.splice(this.#timers.indexOf(next), 1);
      this.#now = next.at;
      next.run();
    }
  }

  async settle<T>(promise: Promise<T>): Promise<T> {
    let over = false;
    const finish = () => { over = true; };
    promise.then(finish, finish);
    await this.until(() => over);
    return promise;
  }
}

let clock = new Clock();
beforeAll(() => {
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const control = new AbortController();
    clock.after(ms, () => control.abort(new DOMException('timed out', 'TimeoutError')));
    return control.signal;
  });
});
afterAll(() => { vi.restoreAllMocks(); });

// ---------------------------------------------------------------- a tab with the extension in it

const dom = new Window();
const parser = new dom.DOMParser();
const pageOf = (url: string, scripts: readonly string[], language = 'en-US') => {
  const page = parser.parseFromString('<html><head></head><body></body></html>', 'text/html');
  if (language) page.documentElement.setAttribute('lang', language);
  const add = (texts: readonly string[]) => texts.forEach((text) => {
    const script = page.createElement('script');
    script.textContent = text;
    page.body.append(script);
  });
  add(scripts);
  Object.defineProperty(page, 'URL', { value: url });
  return { page: page as unknown as Document, add };
};
const STARS = 'https://www.google.com/maps/@/data=!4m2!11m1!3e4';
const idIn = ({ url }: List) => (url.startsWith(STARS) ? STARRED.id : /\/list\/([^/?]+)/.exec(url)![1]!);

const fetchFrom = (google: FakeGoogle): typeof fetch => (input, init) =>
  new Promise((resolve, reject) => {
    if (init?.cache !== 'no-store') google.violations.push('may be answered from the cache');
    if (new URL(String(input)).searchParams.get('authuser') !== google.user) google.violations.push(`${input} for another account`);
    const aborted = new Promise<never>((_, fail) => {
      init?.signal?.addEventListener('abort', () => fail(init.signal!.reason));
    });
    aborted.catch(reject);
    void google.handle(String(input)).then((reply) => {
      if (!reply) return reject(new TypeError('Failed to fetch'));
      const { status, body, location, unfinished } = reply;
      resolve({
        status: location ? 200 : status, url: location ?? String(input),
        text: () => (unfinished ? aborted : Promise.resolve(body)),
      } as Response);
    });
  });

const lists = [
  trueList(1, 'favFixture', 'Favorites', 3),
  trueList(2, 'wantFixture', 'Want to go', 6, { places: new Map([[unsigned(books.fid).join(), books]]) }),
  trueList(7, 'tripsFixture', 'Travel plans', 1, { privacy: 3 }),
  trueList(8, 'savedFixture', 'Saved places', 5, { others: 800 }),
  trueList(3, 'cafeFixture', 'Coffee!*', 4, { others: 2 }),
  trueList(3, 'pizzaFixture', 'Pizza', 7, { emoji: '🍕', privacy: 2 }),
  trueList(3, 'hugeFixture', 'Everything', 8, { others: 600 }),
  // With one place more its page is full, with two it is too long.
  trueList(3, 'edgeFixture', 'Nearly full', 2, { others: 499 }),
  trueList(5, 'followFixture', 'By a friend', 9, { locked: true, places: new Map([[unsigned(books.fid).join(), books]]) }),
  trueList(12, 'newKindFixture', 'Of a new kind', 0),
];
const LONG = 499;
const defaultLists = [
  trueList(1, 'theirFavFixture', 'Favorites', 2, { places: new Map([[unsigned(books.fid).join(), books]]) }),
  trueList(3, 'theirFixture', 'Of the default account', 1),
];

/** What the tests know about one place in one list. */
interface Row {
  /** When each call that is not over began. They run one after another. */
  readonly running: number[];
  /** The number of the last call. */
  call: number;
  /** Requests to write it that reached Google during the call that runs. */
  sent: number;
  /** When it last changed elsewhere. */
  elsewhere: number;
  /** When a write last found that nothing was left to do. */
  already: number;
  failed: boolean;
}

class Tab {
  readonly google: FakeGoogle;
  readonly api: MapsApi;
  readonly broken: string[] = [];
  readonly keys = new Map<string, ListKey>();
  readonly failures: MapsError[] = [];
  /** What each write that did not fail resolved to. */
  readonly results: boolean[] = [];
  readonly made: string[] = [];
  running = 0;
  #calls = 0;
  readonly #rows = new Map<string, Row>();
  readonly #asked = new Map<string, number>();

  constructor(readonly user = '0', readonly language = 'en-US', url = 'https://www.google.com/maps/') {
    clock = new Clock();
    // A spy keeps every signal it returned, and through them whole finished tabs.
    vi.mocked(AbortSignal.timeout).mockClear();
    this.google = new FakeGoogle({ lists, user, defaultLists, language, time: clock });
    this.google.allows = (request) => this.#allows(request);
    const { page, add } = pageOf(url, [], language);
    this.api = createMapsApi(page, fetchFrom(this.google), () => clock.now());
    add(this.google.scripts());
  }

  /** Whether some call that runs needs this write, or some call ever needed this read. */
  #allows(request: string): boolean {
    const [action, id, ids] = request.split(' ');
    if (action === 'getlist') return [...this.#rows.keys()].some((pair) => pair.startsWith(`${id} `));
    // A load that failed may leave its other reads behind.
    if (action === 'place') return this.#asked.has(request);
    if (!this.#asked.get(request)) return false;
    if (action !== 'create') {
      const row = this.#rows.get(`${id} ${ids}`)!;
      row.sent++;
      const fid = ids!.split(',').map((n) => `0x${BigInt(n).toString(16)}`).join(':');
      if (this.google.shows(id!, fid) === (action === 'createitem') && row.elsewhere < row.running[0]!) {
        this.broken.push(`${request}, but getlist showed that nothing was left to do`);
      }
    }
    return true;
  }

  #row(place: Place, id: string): Row {
    const pair = `${id} ${unsigned(place.fid).join()}`;
    const row = this.#rows.get(pair) ?? { running: [], call: 0, sent: 0, elsewhere: -Infinity, already: -Infinity, failed: false };
    this.#rows.set(pair, row);
    return row;
  }

  /** Lets the API send `request` until its call is over. */
  #track<T>(request: string, call: () => Promise<T>, done: (value: T) => void, failed: (error: MapsError) => void): void {
    const count = (by: number) => this.#asked.set(request, (this.#asked.get(request) ?? 0) + by);
    count(1);
    this.running++;
    call().then(done, (error: unknown) => {
      if (!(error instanceof MapsError)) return void this.broken.push(`rejected with ${error}`);
      if (error.message.includes(OWNER)) this.broken.push('an error names the owner');
      this.failures.push(error);
      failed(error);
    }).catch((error: unknown) => this.broken.push(String(error))).finally(() => {
      count(-1);
      this.running--;
    });
  }

  /** The states that the account answering now had at `since` and later. */
  #states(since: number): State[] {
    const history = this.google.signedIn ? this.google.history : this.google.defaultHistory;
    return history.slice(history.findLastIndex((h) => h.at <= since));
  }

  /** What was true of a row at `since` and later. */
  #held(id: string, fid: string, since: number): Set<boolean> {
    return new Set(this.#states(since).map((h) => h.lists.find((l) => l.id === id)?.places.has(unsigned(fid).join()) ?? false));
  }

  /** How far back the truth may lie that a load begun at `from` shows for a row. */
  #reach(id: string, place: Place, from: number): number {
    const row = this.#row(place, id);
    if (this.google.list(id)!.others >= LONG) {
      if (row.elsewhere > from - 46_000) return 46_000;
      return row.failed ? 16_000 : 0;
    }
    const ids = unsigned(place.fid).join();
    const holds = (h: State) => h.lists.find((l) => l.id === id)?.places.has(ids) ?? false;
    const ours = this.google.history.findLast((h, i, all) => i > 0 && !h.elsewhere && holds(h) !== holds(all[i - 1]!));
    return Math.max(ours?.at ?? -Infinity, row.already) > from - 30_000 ? 0 : 16_000;
  }

  load(place: Place | null, checked: (snapshot: Snapshot) => void = () => {}): void {
    const from = clock.now();
    const call = ++this.#calls;
    const made = [...this.made];
    this.#track(`place ${place?.fid ?? LANDMARK}`, () => this.api.load(place), (snapshot) => {
      const shown = snapshot.lists.map(idIn);
      if (new Set(shown).size !== shown.length) this.broken.push('a list twice');
      const [now, ...before] = this.#states(from - 16_000).reverse();
      for (const { id } of now!.lists) {
        const old = before.every((h) => h.lists.some((l) => l.id === id));
        if ((old || made.includes(id)) && !shown.includes(id)) this.broken.push(`load at ${from} misses ${id}`);
      }
      for (const list of snapshot.lists) {
        const id = idIn(list);
        this.keys.set(id, list.key);
        // A new list is remembered for 30 s from the answer, which can come 10 s after Google made it.
        const known = [...this.#states(from - 30_000), ...this.google.history.filter((h) => h.at > from - 40_000)];
        const truth = known.flatMap((h) => h.lists).find((l) => l.id === id);
        const is = [list.name, list.kind, list.emoji, list.shared, list.url];
        const should = truth && [nameIn(truth, this.language), kindOf(truth), truth.emoji || null, truth.privacy !== 1,
          `${id === STARRED.id ? STARS : `https://www.google.com/maps/placelists/list/${id}`}${this.user === '0' ? '' : `?authuser=${this.user}`}`];
        if (JSON.stringify(is) !== JSON.stringify(should)) this.broken.push(`${JSON.stringify(is)} should be ${JSON.stringify(should)}`);
        // A write that began after this load may or may not be in it.
        if (!place || !now!.lists.some((l) => l.id === id) || this.#row(place, id).call > call) continue;
        // Signed out beside others, the default account's Starred looks the same as ours. No write gets through then.
        if (id === STARRED.id && !this.google.signedIn) continue;
        const reach = this.google.signedIn ? this.#reach(id, place, from) : 0;
        if (!this.#held(id, place.fid, from - reach).has(snapshot.memberOf.has(list.key))) this.broken.push(`load at ${from} is wrong about ${id}`);
      }
      if (!place && snapshot.memberOf.size) this.broken.push('membership without a place');
      checked(snapshot);
    }, () => {});
  }

  write(place: Place, id: string, member: boolean): void {
    const row = this.#row(place, id);
    const began = clock.now();
    row.running.push(began);
    row.call = ++this.#calls;
    const over = (failed: boolean) => {
      const { sent } = row;
      Object.assign(row, { sent: 0, failed });
      row.running.shift();
      const alone = row.elsewhere < began;
      return { sent, alone, held: this.#held(id, place.fid, alone ? clock.now() : began) };
    };
    const ids = unsigned(place.fid).join();
    // A star first asks for the place.
    if (id === STARRED.id) this.#asked.set(`place ${place.fid}`, this.#asked.get(`place ${place.fid}`) ?? 0);
    this.#track(
      id === STARRED.id ? `writeaction ${id} ${ids} ${member}`
        : `${member ? 'createitem' : 'deleteitem'} ${id} ${ids} ${place.lat} ${place.lng} ${place.name}`,
      () => this.api.write(place, this.keys.get(id)!, member),
      (already) => {
        const { sent, alone, held } = over(false);
        this.results.push(already);
        if (already) row.already = clock.now();
        if (!held.has(member)) this.broken.push(`write ${member} to ${id} resolved, but Google does not hold it`);
        if (already ? sent > 0 : sent === 0 && alone) this.broken.push(`write ${member} to ${id} resolved to ${already} after ${sent} requests`);
      },
      ({ failure }) => {
        const { alone, held } = over(true);
        const list = this.#states(began).every((h) => h.lists.some((l) => l.id === id)) && this.google.list(id);
        if (failure !== 'refused' || !list || !alone) return;
        if (!list.locked) this.broken.push('refused, but Google did not refuse');
        if (held.has(member)) this.broken.push('refused, but Google holds it');
      },
    );
  }

  create(name: string): void {
    const count = () => this.google.history.flatMap((h) => h.lists).filter((l, i, all) => l.name === name && all.findIndex((o) => o.id === l.id) === i).length;
    this.#track(`create ${name}`, () => this.api.create(name), (list) => {
      const id = idIn(list);
      this.made.push(id);
      this.keys.set(id, list.key);
      const expected = [name, 'own', 0, null, false];
      if (this.google.list(id)?.name !== name || JSON.stringify([list.name, list.kind, list.count, list.emoji, list.shared]) !== JSON.stringify(expected)) {
        this.broken.push(`created ${JSON.stringify(list)}`);
      }
      if (count() !== 1) this.broken.push(`create made ${count()} lists`);
    }, () => {
      if (count() > 1) this.broken.push(`create made ${count()} lists`);
    });
  }

  /** Another tab, a phone or Google's own menu changes the place. */
  elsewhere(place: Place, id: string, member: boolean): void {
    if (!this.google.list(id) || this.google.has(id, place.fid) === member) return;
    this.#row(place, id).elsewhere = clock.now();
    this.google.put(id, place, member);
  }

  deleteElsewhere(id: string): void {
    for (const [pair, row] of this.#rows) if (pair.startsWith(`${id} `)) row.elsewhere = clock.now();
    this.google.lists = this.google.lists.filter((l) => l.id !== id);
  }

  async rest(): Promise<void> {
    await clock.until(() => this.running === 0);
  }

  wait(ms: number): Promise<void> {
    let over = false;
    clock.after(ms, () => { over = true; });
    return clock.until(() => over);
  }

  check(): void {
    expect([...this.broken, ...this.google.violations]).toEqual([]);
    expect(this.google.defaultHistory, 'states of the default account').toHaveLength(1);
  }
}

// ---------------------------------------------------------------- random sessions

const text = fc.array(
  fc.constantFrom('!', '*', '+', '%', '&', '#', '"', "'", '\\', '/', '?', '=', ' ', ':', '*21', '*2A', '%21', '!3m5', 'a', 'B', '7', 'é', '🍜', '👨‍👩‍👧', 'مقهى', 'קפה', '\u200f', '\u202e'),
  { minLength: 1, maxLength: 8 },
).map((parts) => parts.join(''));

const STRANGE = ['', '{}', wire(null), wire([]), wire({}), wire([null]), wire([[]]), wire([null, null]), wire('saved'), wire([null, null, null]),
  wire([[[7, 1], 1, null, [OWNER], OWNER, '', null, null, [[OWNER]]]]), ')]}\'\n[[', '<!DOCTYPE html><title>Hello</title>', JSON.stringify(createitem)];

const plan = (faults: fc.Arbitrary<Fault | null>): fc.Arbitrary<Plan> => fc.record({
  fault: faults,
  landed: fc.boolean(),
  delay: fc.oneof({ weight: 4, arbitrary: fc.integer({ min: 2, max: 900 }) }, { weight: 1, arbitrary: fc.integer({ min: 900, max: 9_900 }) }),
  lag: fc.integer({ min: 0, max: 16_000 }),
  strange: fc.constantFrom(...STRANGE),
});
const anyFault = fc.constantFrom<Fault>('request lost', 'answer lost', 'no answer', 'half an answer', 400, 429, 'sorry', 500, 'strange');
const faulty = plan(fc.oneof({ weight: 2, arbitrary: fc.constant(null) }, { weight: 1, arbitrary: anyFault }));

type Command = { readonly then: number | 'rest' } & (
  | { readonly t: 'load'; readonly place: 0 | 1 | null }
  /** `list` is an ID, or the number of a list this session created. */
  | { readonly t: 'write' | 'elsewhere'; readonly place: 0 | 1; readonly list: string | number; readonly member: boolean }
  | { readonly t: 'create'; readonly name: string }
  | { readonly t: 'delete elsewhere'; readonly list: string }
  | { readonly t: 'expire' | 'sign out' });

const next = fc.oneof(
  { weight: 3, arbitrary: fc.constant('rest' as const) },
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 1_500 }) },
  { weight: 1, arbitrary: fc.integer({ min: 1_500, max: 35_000 }) },
);
// Often the same few rows, so that writes meet.
const row = {
  place: fc.constantFrom(0 as const, 0 as const, 0 as const, 1 as const),
  list: fc.oneof(
    fc.constantFrom('cafeFixture', 'cafeFixture', 'hugeFixture', 'edgeFixture', STARRED.id),
    fc.constantFrom(...[...lists, ...defaultLists].map((l) => l.id)),
    fc.nat(1),
  ),
  member: fc.boolean(),
  then: next,
};
const harmless: fc.WeightedArbitrary<Command>[] = [
  { weight: 5, arbitrary: fc.record({ t: fc.constant('load' as const), place: fc.constantFrom(0 as const, 0 as const, 1 as const, null), then: next }) },
  { weight: 7, arbitrary: fc.record({ t: fc.constant('write' as const), ...row }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('elsewhere' as const), ...row }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('create' as const), name: text, then: next }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('delete elsewhere' as const), list: fc.constantFrom('pizzaFixture', 'tripsFixture'), then: next }) },
];
const harmful: fc.WeightedArbitrary<Command>[] = [
  { weight: 1, arbitrary: fc.record({ t: fc.constantFrom('expire' as const, 'sign out' as const), then: next }) },
];

const session = (plans: fc.Arbitrary<Plan>, ...commands: fc.WeightedArbitrary<Command>[]) => fc.record({
  user: fc.constantFrom('0', '1', '12'),
  language: fc.constantFrom('en', 'de-US', 'zh-TW', 'pt-BR', 'iw-US'),
  inUrl: fc.boolean(),
  names: fc.tuple(text, text),
  plans: fc.array(plans, { maxLength: 40 }),
  commands: fc.array(fc.oneof(...commands), { minLength: 1, maxLength: 14 }),
});
type Session = ReturnType<typeof session> extends fc.Arbitrary<infer S> ? S : never;

async function play({ user, language, inUrl, names, plans, commands }: Session): Promise<Tab> {
  const tab = new Tab(user, language, `https://www.google.com/maps/${inUrl ? `u/${user}/` : ''}place/x`);
  const places = [{ ...books, name: names[0] }, { ...mill, name: names[1] }] as const;
  tab.load(null);
  await tab.rest();
  tab.google.plans = [...plans];
  for (const [i, c] of commands.entries()) {
    if (c.t === 'load') tab.load(c.place === null ? null : places[c.place]);
    if (c.t === 'write' || c.t === 'elsewhere') {
      const id = typeof c.list === 'string' ? c.list : tab.made[c.list] ?? '';
      if (tab.keys.has(id)) tab[c.t](places[c.place], id, c.member);
    }
    if (c.t === 'create') tab.create(`${c.name} ${i}`);
    if (c.t === 'delete elsewhere') tab.deleteElsewhere(c.list);
    if (c.t === 'expire' || c.t === 'sign out') {
      await tab.rest();
      if (c.t === 'expire') tab.google.expireTokens();
      else tab.google.signedIn = false;
    }
    await (c.then === 'rest' ? tab.rest() : tab.wait(c.then));
    tab.check();
  }
  await tab.rest();
  tab.check();
  return tab;
}

const RUNS = { numRuns: 1_500 };

describe('random sessions', () => {
  test('whatever goes wrong, settled writes are true, loads show the truth, and nothing else is touched', async () => {
    await fc.assert(fc.asyncProperty(session(faulty, ...harmless, ...harmful), async (s) => {
      const tab = await play(s);
      // Once Google answers again, every place loads and is right, and writes work.
      tab.google.plans = [];
      tab.google.signedIn = true;
      const failed = tab.failures.length;
      tab.load(books);
      tab.load(mill);
      await tab.rest();
      tab.write(books, 'cafeFixture', !tab.google.has('cafeFixture', books.fid));
      await tab.rest();
      await tab.wait(31_000);
      tab.load(books, (snapshot) => expect(snapshot.lists.map(idIn).toSorted()).toEqual(tab.google.lists.map((l) => l.id).toSorted()));
      await tab.rest();
      expect(tab.failures.slice(failed)).toEqual([]);
      tab.check();
    }), RUNS);
  }, 60_000);

  test('while Google answers, only locked and deleted lists are refused, whatever the delays and changes elsewhere', async () => {
    await fc.assert(fc.asyncProperty(session(plan(fc.constant(null)), ...harmless), async (s) => {
      expect((await play(s)).failures.filter((e) => e.failure !== 'refused')).toEqual([]);
    }), RUNS);
  }, 60_000);
});

// ---------------------------------------------------------------- one thing at a time

const fail = (fault: Fault, landed = true, strange = wire([])): Plan => ({ ...calm, fault, landed, strange });

/** A tab that has loaded once, with Google then set to answer by `plans`. */
async function ready(...plans: Plan[]): Promise<Tab> {
  const tab = new Tab();
  tab.load(books);
  await tab.rest();
  tab.google.log.length = 0;
  tab.google.plans = plans;
  return tab;
}

describe('failures', () => {
  const faults: [Fault, string][] = [
    ['request lost', 'offline'], ['answer lost', 'offline'], ['no answer', 'offline'], ['half an answer', 'offline'],
    [429, 'rate-limited'], ['sorry', 'rate-limited'], [500, 'changed'], ['strange', 'changed'], [400, 'changed'],
  ];

  test.each(faults)('%s is %s', async (fault, why) => {
    for (const landed of [true, false]) {
      const tab = await ready();
      const lands = fault === 'answer lost' || (fault !== 'request lost' && fault !== 400 && landed);
      const run = async (call: () => void, ...plans: Plan[]) => {
        tab.google.plans = plans;
        tab.google.log.length = 0;
        const before = tab.failures.length;
        call();
        await tab.rest();
        return [tab.failures[before]?.failure ?? 'resolved', tab.google.log.join()];
      };
      const bad = fail(fault, landed);
      const cafe = (member: boolean) => {
        tab.google.put('cafeFixture', books, !member);
        return () => tab.write(books, 'cafeFixture', member);
      };
      expect((await run(() => tab.load(books), bad))[0]).toBe(why);
      expect(await run(() => tab.create('Tea'), bad)).toEqual([why, lands ? 'page' : '']);
      expect(await run(() => tab.create('Tea'), calm, bad)).toEqual([why, lands ? 'page,create' : 'page']);
      expect(await run(cafe(true), bad)).toEqual([why, lands ? 'getlist' : '']);
      await run(() => tab.load(books));
      expect(await run(cafe(true), calm, bad)).toEqual(lands ? ['resolved', 'getlist,createitem,getlist'] : [why, 'getlist,getlist']);
      await run(() => tab.load(books));
      expect((await run(cafe(true), calm, bad, bad))[0]).toBe(why);
      await run(() => tab.load(books));
      expect(await run(cafe(false), calm, bad)).toEqual(lands ? ['resolved', 'getlist,deleteitem,getlist'] : [why, 'getlist,getlist']);
      await run(() => tab.load(books));
      expect((await run(cafe(false), calm, bad, bad))[0]).toBe(why);
      await run(() => tab.load(books));
      expect((await run(cafe(false), calm, calm, bad))[0]).toBe(why);
      tab.check();
    }
  });

  test.each(STRANGE)('an unknown answer is never taken for a yes: %s', async (strange) => {
    for (const landed of [true, false]) {
      const bad = fail('strange', landed, strange);
      const tab = await ready(calm, bad);
      tab.create('Tea');
      await tab.rest();
      expect(tab.google.log).toEqual(landed ? ['page', 'create'] : ['page']);
      for (const member of [true, false]) {
        tab.google.put('cafeFixture', books, !member);
        for (const plans of [[bad], [calm, bad, bad]]) {
          tab.google.plans = plans;
          tab.write(books, 'cafeFixture', member);
          await tab.rest();
        }
      }
      tab.google.plans = [bad];
      tab.load(books);
      await tab.rest();
      expect(tab.failures.map((e) => e.failure)).toEqual(Array(6).fill('changed'));
      tab.load(books);
      await tab.rest();
      expect(tab.failures).toHaveLength(6);
      tab.check();
    }
  });

  test('a list that is gone refuses saves and removals, and does not break the next load', async () => {
    const tab = await ready();
    tab.google.lists = tab.google.lists.filter((l) => l.id !== 'cafeFixture');
    for (const member of [true, false]) {
      tab.write(books, 'cafeFixture', member);
      await tab.rest();
    }
    expect(tab.google.log).toEqual(['getlist', 'getlist']);
    tab.write(books, 'pizzaFixture', true);
    await tab.rest();
    tab.google.lists = tab.google.lists.filter((l) => l.id !== 'pizzaFixture');
    tab.load(books);
    await tab.rest();
    expect(tab.failures.map((e) => e.failure)).toEqual(['refused', 'refused']);
    tab.check();
  });

  test('without a certain account or a language nothing is sent', async () => {
    const scripts = (user: string) => pageScripts.scripts.map((s) => s.replace('"QrtxK\":\"0"', `"QrtxK":"${user}"`));
    const cases: [url: string, scripts: readonly string[], sent: boolean, language?: string][] = [
      ['https://www.google.com/maps/', scripts('0'), false, ''],
      ['https://www.google.com/maps/u/1/place/x', scripts('0'), false],
      ['https://www.google.com/maps/u/0', scripts('1'), false],
      ['https://www.google.com/maps/u/1', scripts('11'), false],
      ['https://www.google.com/maps/', scripts('x'), false],
      ['https://www.google.com/maps/', [], false],
      ['https://www.google.com/maps/u/1/place/x', scripts('1'), true],
      ['https://www.google.com/maps/search/maps+u+1/', scripts('0'), true],
    ];
    for (const [url, texts, sent, language] of cases) {
      const calls: ((api: MapsApi) => Promise<unknown>)[] = [
        (api) => api.load(null), (api) => api.create('Tea'), (api) => api.write(books, '1:x' as ListKey, false), (api) => api.write(books, '1:x' as ListKey, true)];
      for (const call of calls) {
        const fetcher = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('Failed to fetch')));
        const api = createMapsApi(pageOf(url, texts, language).page, fetcher, () => 0);
        expect(await why(call(api))).toBe(sent ? 'offline' : 'changed');
        expect(fetcher.mock.calls.length > 0).toBe(sent);
      }
    }
  });
});

describe('tokens', () => {
  const save = async (tab: Tab, id: string) => {
    tab.google.log.length = 0;
    tab.write(mill, id, true);
    await tab.rest();
    return tab.google.log.join();
  };

  test('come with a load, and last five minutes', async () => {
    const tab = await ready();
    expect(await save(tab, 'cafeFixture')).toBe('getlist,createitem');
    await tab.wait(5 * 60_000);
    expect(await save(tab, 'pizzaFixture')).toBe('getlist,page,createitem');
    expect(await save(tab, 'favFixture')).toBe('getlist,createitem');
    tab.check();
  });

  test('do not hold up the lists, but a write waits for them', async () => {
    const tab = await ready(calm, { ...calm, delay: 5_000 });
    let loaded = 0;
    const from = clock.now();
    tab.load(books, () => { loaded = clock.now() - from; });
    await tab.wait(500);
    expect(loaded).toBe(calm.delay);
    expect(await save(tab, 'cafeFixture')).toBe('getlist,page,createitem');
    tab.check();
  });

  test('are asked for again if that failed', async () => {
    for (const fault of ['request lost', 'no answer', 500, 'strange'] as const) {
      const tab = await ready(calm, fail(fault));
      tab.load(books);
      await tab.rest();
      expect(await save(tab, 'cafeFixture')).toContain('getlist,page,createitem'.slice(fault === 'no answer' ? 8 : 0));
      expect(tab.failures).toEqual([]);
      tab.check();
    }
  });

  test('that are refused are dropped, and the write is not sent again', async () => {
    const tab = await ready();
    tab.google.expireTokens();
    expect(await save(tab, 'cafeFixture')).toBe('getlist,createitem,getlist');
    expect(tab.failures.map((e) => e.failure)).toEqual(['changed']);
    expect(await save(tab, 'cafeFixture')).toBe('getlist,page,createitem');
    tab.google.plans = [calm, fail(400)];
    tab.google.log.length = 0;
    tab.create('Tea');
    await tab.rest();
    expect([tab.google.log, tab.failures.length]).toEqual([['page'], 2]);
    tab.check();
  });
});

describe('an account that has signed out', () => {
  test('as the only one: signed-out', async () => {
    const tab = await ready();
    tab.google.signedIn = false;
    tab.load(null);
    await tab.rest();
    expect(tab.failures.map((e) => e.failure)).toEqual(['signed-out']);
  });

  test('beside others: nothing is written to the default account', async () => {
    const tab = new Tab('1');
    tab.load(books);
    await tab.rest();
    tab.google.signedIn = false;
    tab.create('Tea');
    tab.write(books, 'cafeFixture', true);
    tab.write(books, 'wantFixture', false);
    await tab.rest();
    expect(tab.failures.map((e) => e.failure).toSorted()).toEqual(['changed', 'refused', 'refused']);
    tab.load(books);
    await tab.rest();
    expect(tab.keys.has('theirFixture')).toBe(true);
    tab.write(books, 'theirFixture', true);
    tab.write(books, 'theirFavFixture', false);
    tab.write(books, STARRED.id, true);
    await tab.rest();
    expect(tab.failures.slice(3).map((e) => e.failure)).toEqual(['changed', 'changed', 'changed']);
    tab.check();
  });
});

describe('what is already so', () => {
  test('is not written again, and is not ours to undo', async () => {
    const tab = await ready();
    tab.write(books, 'wantFixture', true);
    tab.write(books, 'cafeFixture', false);
    await tab.rest();
    expect([tab.results, tab.google.log]).toEqual([[true, true], ['getlist', 'getlist']]);
    tab.write(books, 'cafeFixture', true);
    tab.write(books, 'cafeFixture', true);
    await tab.rest();
    expect(tab.results.slice(2)).toEqual([false, true]);
    tab.check();
  });

  test('is shown by the next load, however late Google is', async () => {
    const tab = await ready();
    tab.elsewhere(books, 'cafeFixture', true);
    tab.write(books, 'cafeFixture', true);
    await tab.rest();
    tab.google.plans = [{ ...calm, lag: 16_000 }];
    tab.load(books, ({ memberOf }) => expect(memberOf.has(tab.keys.get('cafeFixture')!)).toBe(true));
    await tab.rest();
    expect(tab.results).toEqual([true]);
    tab.check();
  });

  test('cannot be known of a long list, so the save is sent', async () => {
    const tab = await ready();
    tab.google.put('hugeFixture', books, true);
    tab.write(books, 'hugeFixture', true);
    await tab.rest();
    expect([tab.results, tab.google.log]).toEqual([[false], ['getlist', 'createitem']]);
    tab.check();
  });
});

describe('a list too long for one getlist answer', () => {
  const lost = fail('request lost');
  const late = { ...calm, lag: 16_000 };
  const holds = async (tab: Tab) => {
    let member: boolean | undefined;
    tab.google.plans = [late];
    tab.load(books, ({ memberOf }) => { member = memberOf.has(tab.keys.get('hugeFixture')!); });
    await tab.rest();
    return member;
  };

  test('takes a removal at its word, also when the check fails', async () => {
    for (const [check, whys] of [[calm, []], [lost, ['offline']]] as const) {
      const tab = await ready();
      tab.google.put('hugeFixture', books, true);
      await tab.wait(20_000);
      tab.google.plans = [calm, calm, check];
      tab.write(books, 'hugeFixture', false);
      await tab.rest();
      expect(tab.failures.map((e) => e.failure)).toEqual(whys);
      expect(await holds(tab)).toBe(false);
      tab.check();
    }
  });

  test('forgets an older write to the row together with the unclear one', async () => {
    const tab = await ready();
    tab.write(books, 'hugeFixture', false);
    await tab.rest();
    tab.google.plans = [calm, fail('answer lost')];
    tab.write(books, 'hugeFixture', true);
    await tab.rest();
    await tab.wait(17_000);
    expect(await holds(tab)).toBe(true);
    tab.check();
  });

  test('keeps what a write left when the next one is never sent', async () => {
    const tab = await ready();
    tab.write(books, 'hugeFixture', true);
    await tab.rest();
    tab.google.plans = [lost];
    tab.write(books, 'hugeFixture', false);
    await tab.rest();
    expect(await holds(tab)).toBe(true);
    // The load gets no tokens, and neither does the write after its check.
    tab.google.plans = [calm, lost, calm, calm, lost];
    tab.load(books);
    await tab.rest();
    tab.google.log.length = 0;
    tab.write(books, 'hugeFixture', false);
    await tab.rest();
    expect(tab.google.log).toEqual(['getlist']);
    expect(tab.failures).toHaveLength(2);
    expect(await holds(tab)).toBe(true);
    // And that does not make it younger: 30 seconds after the save, Google knows better.
    tab.google.put('hugeFixture', books, false);
    await tab.wait(20_000);
    tab.google.plans = [lost];
    tab.write(books, 'hugeFixture', false);
    await tab.rest();
    await tab.wait(10_000);
    expect(await holds(tab)).toBe(false);
    tab.check();
  });

  test.each<[Fault, string]>([['answer lost', 'offline'], [429, 'rate-limited'], [500, 'changed'], ['strange', 'changed']])(
    'rejects an unclear write (%s) with its own failure, then shows what Google shows',
    async (fault, why) => {
      for (const member of [true, false]) {
        for (const check of [calm, lost]) {
          const tab = await ready();
          tab.google.put('hugeFixture', books, !member);
          await tab.wait(20_000);
          tab.google.plans = [calm, fail(fault), check];
          tab.write(books, 'hugeFixture', member);
          await tab.rest();
          expect(tab.failures.map((e) => e.failure)).toEqual([why]);
          expect(await holds(tab)).toBe(!member);
          await tab.wait(16_000);
          expect(await holds(tab)).toBe(member);
          expect(tab.failures).toHaveLength(1);
          tab.check();
        }
      }
    },
  );
});

describe('Starred places', () => {
  const starred = async (tab: Tab, lag = 16_000) => {
    let member: boolean | undefined;
    tab.google.plans = [{ ...calm, lag }];
    tab.load(books, ({ memberOf }) => { member = memberOf.has(tab.keys.get(STARRED.id)!); });
    await tab.rest();
    return member;
  };

  test('take new tokens for every star, and are right before Google says so', async () => {
    const tab = await ready();
    for (const member of [true, false]) {
      tab.google.log.length = 0;
      tab.write(books, STARRED.id, member);
      await tab.rest();
      expect(tab.google.log).toEqual(['page', 'place', 'writeaction']);
      expect(await starred(tab)).toBe(member);
    }
    expect(tab.results).toEqual([false, false]);
    tab.check();
  });

  test('after an unclear star, show what Google shows', async () => {
    const tab = await ready();
    tab.write(books, STARRED.id, true);
    await tab.rest();
    await tab.wait(17_000);
    tab.google.plans = [calm, calm, fail('answer lost')];
    tab.write(books, STARRED.id, false);
    await tab.rest();
    expect(tab.failures.map((e) => e.failure)).toEqual(['offline']);
    expect(await starred(tab)).toBe(true);
    expect(await starred(tab, 0)).toBe(false);
    tab.check();
  });
});

// Races too exact for random sessions to meet often. Tab.load compares each answer with the truth.
describe('a load', () => {
  const late = { ...calm, lag: 16_000 };
  const member = (tab: Tab, id: string, expected: boolean) => ({ memberOf }: Snapshot) =>
    expect(memberOf.has(tab.keys.get(id)!)).toBe(expected);

  test('waits for the writes to this place that already run', async () => {
    const tab = await ready({ ...calm, delay: 3_000 }, { ...calm, delay: 3_000 });
    tab.write(books, 'cafeFixture', true);
    tab.write(books, 'cafeFixture', false);
    tab.write(books, 'cafeFixture', true);
    await tab.wait(10);
    tab.google.plans.push(late);
    tab.load(books, member(tab, 'cafeFixture', true));
    await tab.rest();
    expect(tab.results).toEqual([false, false, false]);
    tab.check();
  });

  test('does not wait for the writes to another place', async () => {
    const tab = await ready({ ...calm, delay: 9_000 });
    tab.write(mill, 'cafeFixture', true);
    await tab.wait(10);
    const from = clock.now();
    let took = 0;
    tab.load(books, () => { took = clock.now() - from; });
    await tab.rest();
    expect(took).toBe(calm.delay);
    tab.check();
  });

  test('shows what changed elsewhere right after our write', async () => {
    const tab = await ready();
    tab.write(books, 'cafeFixture', true);
    tab.write(books, 'wantFixture', false);
    await tab.rest();
    tab.elsewhere(books, 'cafeFixture', false);
    tab.elsewhere(books, 'wantFixture', true);
    tab.google.plans = [late];
    tab.load(books, (snapshot) => {
      member(tab, 'cafeFixture', false)(snapshot);
      member(tab, 'wantFixture', true)(snapshot);
    });
    await tab.rest();
    tab.check();
  });

  test('checks a write whose own check failed', async () => {
    const tab = await ready(calm, fail('answer lost'), fail('no answer'));
    tab.write(books, 'cafeFixture', true);
    await tab.rest();
    expect(tab.failures).toHaveLength(1);
    tab.google.plans = [late];
    tab.load(books, member(tab, 'cafeFixture', true));
    await tab.rest();
    tab.check();
  });

  test('that cannot check fails', async () => {
    const tab = await ready();
    tab.write(books, 'cafeFixture', true);
    await tab.rest();
    tab.google.plans = [late, calm, fail('request lost')];
    tab.load(books);
    await tab.rest();
    expect(tab.failures.map((e) => e.failure)).toEqual(['offline']);
  });

  test('still includes a save that turned 30 seconds old while it ran', async () => {
    const tab = await ready();
    tab.write(books, 'cafeFixture', true);
    await tab.rest();
    await tab.wait(14_000);
    tab.google.plans = [{ ...calm, delay: 9_900 }];
    tab.write(books, 'pizzaFixture', true);
    await tab.wait(10);
    tab.google.plans = [{ ...late, delay: 10 }, calm, { ...calm, delay: 9_900 }];
    tab.load(books, member(tab, 'cafeFixture', true));
    await tab.rest();
    tab.check();
  });
});

// ---------------------------------------------------------------- fixtures

/** An API whose requests are answered in turn by these bodies, and the URLs it asked. Token pages come on their own. */
function scripted(...bodies: unknown[]) {
  const asked: URL[] = [];
  const { page } = pageOf('https://www.google.com/maps/', pageScripts.scripts, 'pt-BR');
  const respond = (status: number, text: string) => Promise.resolve({ status, url: '', text: () => Promise.resolve(text) } as Response);
  const api = createMapsApi(page, (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/maps') return respond(200, pageScripts.scripts.map((text) => `<script>${text}</script>`).join(''));
    asked.push(url);
    const body = bodies.shift();
    return body === refusedToken ? respond(refusedToken.status, refusedToken.body) : respond(200, wire(body));
  }, () => 0);
  return { api, asked, pb: (i: number) => readPb(asked[i]!.searchParams.get('pb')!) };
}
const cafe = '1:cafeFixtureListIdNotRe' as ListKey;
const why = (promise: Promise<unknown>) => promise.then(() => 'resolved', (e: MapsError) => e.failure);

describe('fixtures', () => {
  test('every fixture is used here or by the page tests', () => {
    const files = readdirSync(new URL('./fixtures/', import.meta.url)).toSorted();
    expect(files).toEqual(['create.json', 'createitem-incomplete-item.json', 'createitem-unknown-list.json', 'createitem.json',
      'deleteitem.json', 'error-refused-token.json', 'getlist-unknown-list.json', 'getlist-with-place.json', 'getlist-without-place.json',
      'page-scripts.json', 'place-saved-in-two.json', 'place-signed-out.json', 'place-unknown.json', 'place-unsaved.json', 'urls.json', 'writeaction.json']);
  });

  test('places', async () => {
    const two = await scripted(savedInTwo).api.load(books);
    expect(two.lists.map((l) => [l.name, l.kind, l.count, l.emoji, l.shared])).toEqual([
      ['Coffee to try', 'own', 12, null, false],
      ['Saved places', 'saved-places', 23, null, false],
      ['Pizza night', 'own', 7, '🍕', false],
      ['Want to go', 'want-to-go', 86, null, false],
      ['Trip with friends', 'own', 2, null, true],
      ['Empty list', 'own', 0, null, false],
      ['Favorites', 'favorites', 4, null, false],
      ['Travel plans', 'travel-plans', 5, null, false],
      ['Starred places', 'starred', null, null, false],
    ]);
    expect(two.lists[0]!.url).toBe('https://www.google.com/maps/placelists/list/cafeFixtureListIdNotRe');
    expect(two.lists.filter((l) => two.memberOf.has(l.key)).map((l) => l.name)).toEqual(['Coffee to try', 'Want to go']);
    const none = await scripted(unsaved).api.load(books);
    expect([none.lists, none.memberOf.size]).toEqual([two.lists, 0]);
    expect((await scripted(savedInTwo).api.load(null)).memberOf.size).toBe(0);
    expect(await why(scripted(signedOut).api.load(null))).toBe('signed-out');
    expect(await why(scripted(unknownPlace).api.load(books))).toBe('changed');
  });

  test('writes', async () => {
    const save = (...bodies: unknown[]) => why(scripted(listWithout, ...bodies).api.write(books, cafe, true));
    const remove = (...bodies: unknown[]) => why(scripted(listWith, ...bodies).api.write(books, cafe, false));
    expect(await save(createitem)).toBe('resolved');
    expect(await save(unknownList)).toBe('refused');
    expect(await save(incomplete)).toBe('refused');
    expect(await save([], listWith)).toBe('resolved');
    expect(await save([], listWithout)).toBe('changed');
    expect(await save(refusedToken, listWithout)).toBe('changed');
    expect(await remove(deleteitem, listWithout)).toBe('resolved');
    expect(await remove(deleteitem, listWith)).toBe('refused');
    expect(await scripted(listWith).api.write(books, cafe, true)).toBe(true);
    expect(await scripted(listWithout).api.write(books, cafe, false)).toBe(true);
    expect(await why(scripted(listGone).api.write(books, cafe, true))).toBe('refused');
    expect(await why(scripted(listGone).api.write(books, cafe, false))).toBe('refused');
    const { expect: tokens } = pageScripts;
    const { api, asked, pb } = scripted(listWithout, createitem, listWith, deleteitem, listWithout, created);
    await api.write(books, cafe, true);
    await api.write(books, cafe, false);
    const list = await api.create('Tea');
    expect(asked.map((u) => [u.searchParams.get('authuser'), u.searchParams.get('hl')])).toEqual(Array(6).fill([tokens.session, 'pt-BR']));
    expect([pb(1)['4s'], pb(3)['4s'], pb(5)['9s']]).toEqual([tokens.createitem, tokens.deleteitem, tokens.create]);
    expect(list).toEqual({
      key: '1:newlFixtureListIdNotRe', name: 'Tea', count: 0, kind: 'own', emoji: null, shared: false,
      url: 'https://www.google.com/maps/placelists/list/newlFixtureListIdNotRe',
    });
  });

  test('stars', async () => {
    const star = '4:' as ListKey;
    const { expect: tokens, scripts } = pageScripts;
    const { api, asked, pb } = scripted(unsaved, writeaction, savedInTwo, writeaction);
    expect([await api.write(books, star, true), await api.write(books, star, false)]).toEqual([false, false]);
    expect([1, 3].map((i) => asked[i]!.pathname)).toEqual(Array(2).fill('/maps/preview/placeactions/writeaction'));
    expect([1, 3].map(pb)).toEqual(['0', '2'].map((to) => ({
      '1m': { '1s': tokens.writeaction },
      '2m': { '1e': '1', '3m': { '1s': books.fid, '2s': 'Lantern Street Books, 12 Lantern St, Springfield, PA 19000' }, '8e': to },
      '3m': { '1s': /kEI='(.*?)'/.exec(scripts[0]!)![1], '7e': '81' },
    })));

    const [, , link] = writeaction;
    for (const odd of [[], [0], [0, null, null], [0, null, []], [1, null, link], ['0', null, link], [null, null, link], [null, [4, '']], createitem, refusedToken]) {
      expect(await why(scripted(unsaved, odd).api.write(books, star, true)), JSON.stringify(odd)).toBe('changed');
    }
    for (const address of [null, '', 7]) {
      const place: any = structuredClone(unsaved);
      place[6][18] = address;
      const { api, asked } = scripted(place, writeaction);
      expect([await why(api.write(books, star, true)), asked.length]).toEqual(['changed', 1]);
    }

    const place: any = structuredClone(savedInTwo);
    place[6][25][15].push([place[6][25][18].find((row: any) => row[0][0] === 4), 'STARRED']);
    const { lists, memberOf } = await scripted(place).api.load(books);
    expect(lists.filter((l) => memberOf.has(l.key)).map((l) => l.name)).toEqual(['Coffee to try', 'Want to go', 'Starred places']);
    expect(lists.at(-1)).toMatchObject({ key: star, url: 'https://www.google.com/maps/@/data=!4m2!11m1!3e4' });
  });

  test('every place URL is sent as it was read', async () => {
    for (const { place } of urls) {
      if (!place) continue;
      const { api, pb } = scripted(listWithout, createitem);
      await api.write(place, cafe, true);
      const [hi, cid] = unsigned(place.fid);
      const ids = { '1y': hi!, '2y': cid! };
      expect(pb(1)['2m']).toEqual({
        '2m': { '6m': { '3d': place.lat, '4d': place.lng }, '7m': ids }, '3s': place.name, '9m': { '1m': { '1e': '1' }, '2m': ids },
      });
    }
  });

  test('a full answer without the place proves nothing', async () => {
    const full: unknown[] = structuredClone(listWith);
    const places = (full[0] as unknown[][])[8]!;
    const other = JSON.parse(JSON.stringify(places[0]).replaceAll('-9175501795373599779', '5'));
    const answer = (n: number) => { (full[0] as unknown[])[8] = Array(n).fill(other); return full; };
    expect(await scripted(answer(499)).api.write(books, cafe, false)).toBe(true);
    expect(await scripted(answer(500), deleteitem, answer(500)).api.write(books, cafe, false)).toBe(false);
    expect(await scripted(answer(500), createitem).api.write(books, cafe, true)).toBe(false);
    expect(await why(scripted(answer(500), [], answer(500)).api.write(books, cafe, false))).toBe('changed');
  });

  test('a list of an unknown type is an own list', async () => {
    const [body, id] = [structuredClone(savedInTwo) as unknown[], 'cafeFixtureListIdNotRe'];
    const text = JSON.stringify(body).replaceAll(`[3,"${id}"]`, `[23,"${id}"]`);
    const { api, pb } = scripted(JSON.parse(text), listWithout, createitem);
    const { lists: [list], memberOf } = await api.load(books);
    expect(list).toMatchObject({ key: `1:${id}`, kind: 'own', name: 'Coffee to try' });
    expect(memberOf.has(list!.key)).toBe(true);
    await api.write(books, list!.key, true);
    expect(pb(2)['1m']).toEqual({ '1s': id, '2e': '1', '3m': { '1e': '1' } });
  });

  test('a field of another type is never read as something else', async () => {
    type Call = (api: MapsApi) => Promise<unknown>;
    const load: Call = (api) => api.load(books);
    const remove: Call = (api) => api.write(books, cafe, false);
    const create: Call = (api) => api.create('Tea');
    // What each position may hold besides what the fixture has there.
    const cells: [call: Call, body: unknown, path: string, wrong: unknown[]][] = [
      [load, savedInTwo, '6.25', [null, 'x', 7, [], {}]],
      [load, savedInTwo, '6.25.18', [null, 'x', 7, {}]],
      [load, savedInTwo, '6.25.18.0', [null, 'x', 7, [], ['x']]],
      [load, savedInTwo, '6.25.18.0.0', [null, 'x', 7, [], ['x', 'y'], ['1', 'y'], [3, 7], [3, '']]],
      [load, savedInTwo, '6.25.18.0.1', [null, 7, ['x']]],
      [load, savedInTwo, '6.25.18.0.3', [null, '1', true, [1]]],
      [load, savedInTwo, '6.25.18.0.5', ['4', true, [4]]],
      [load, savedInTwo, '6.25.18.0.10', [null, '4', [4]]],
      [load, savedInTwo, '6.25.18.0.16', [null, 4, ['x']]],
      [load, savedInTwo, '6.25.15', ['x', 7, {}, ['x'], [[]], [[[]]], [[['x']]], [[[3, 7]]]]],
      [remove, listWith, '0', [7, 'x', [], {}, null]],
      [remove, listWith, '0.0.0', [null, 'another list', 7]],
      [remove, listWith, '0.8', ['x', 7, {}, ['x'], [[]], [null]]],
      [remove, listWith, '0.8.0.8', [null, 'x', 7, {}]],
      [remove, listWith, '0.8.0.8.1', ['x', 7, [], {}, ['5'], ['5', 6], ['5', 'x'], ['5', '6', '7'], ['5', null]]],
      [create, created, '0', [null, 'x', 7, [], [[]], [[[]]], [[[7]]], [[['']]]]],
    ];
    for (const [call, body, path, wrongs] of cells) {
      const steps = path.split('.').map(Number);
      for (const wrong of wrongs) {
        const copy = structuredClone(body);
        steps.slice(0, -1).reduce<any>((v, i) => v[i], copy)[steps.at(-1)!] = wrong;
        const { api } = scripted(copy);
        expect(await why(call(api)), `${path} = ${JSON.stringify(wrong)}`).toBe('changed');
      }
    }
  });
});
