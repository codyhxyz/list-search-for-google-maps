// A small Google Maps that speaks architecture/maps-api.md strictly. It knows no test runner and no
// browser: whoever serves it, a fake fetch or an HTTP server, passes each URL to `handle` and sends
// back what it returns.
//
// Where the document says nothing, this Google does what would hurt us most. So a token works for any
// account, and saving a place again is a request of its own that `log` shows.

import type { List, Place } from '../lib/types';
import refusedToken from './fixtures/error-refused-token.json' with { type: 'json' };
import pageScripts from './fixtures/page-scripts.json' with { type: 'json' };

export const OWNER = 'Fixture Person 01';

export interface TrueList {
  readonly id: string;
  readonly type: number;
  readonly name: string;
  readonly emoji: string;
  /** 1 is Private. */
  readonly privacy: number;
  readonly changed: number;
  readonly places: ReadonlyMap<string, Place>;
  /** How many more places are in it. getlist gives them first, and never more than 500 in all. */
  readonly others: number;
  /** Google refuses to save here, and ignores removals. */
  readonly locked: boolean;
}

export type Fault = 'request lost' | 'answer lost' | 'no answer' | 'half an answer' | 400 | 429 | 'sorry' | 500 | 'strange';

/** How Google treats one request. */
export interface Plan {
  readonly fault: Fault | null;
  /** Whether a request that gets a bad answer still took effect. */
  readonly landed: boolean;
  /** Milliseconds until the answer. The request takes effect halfway. */
  readonly delay: number;
  /** How old the lists and membership in a place answer are, in milliseconds. */
  readonly lag: number;
  /** The body, for the fault 'strange'. */
  readonly strange: string;
}
export const calm: Plan = { fault: null, landed: true, delay: 400, lag: 0, strange: '' };

export interface Reply {
  readonly status: number;
  readonly body: string;
  readonly type: 'text/html' | 'application/json';
  /** Set with status 302. */
  readonly location?: string;
  /** Send the headers, and then never the body. */
  readonly unfinished?: true;
}

export interface Time {
  now(): number;
  after(ms: number, run: () => void): void;
}
const realTime: Time = { now: Date.now, after: (ms, run) => { setTimeout(run, ms); } };

type Tree = { [field: string]: string | Tree };

/** Reads a pb strictly by its counts. */
export function readPb(pb: string): Tree {
  const [before, ...fields] = pb.split('!');
  if (before !== '') throw new Error('pb must start with !');
  const group = (size: number): Tree => {
    if (size > fields.length) throw new Error('a group counts more fields than there are');
    const end = fields.length - size;
    const tree: Tree = {};
    while (fields.length > end) {
      const [, name, type, value] = /^(\d+([a-z]))([^]*)$/.exec(fields.shift()!) ?? [];
      if (!name || value === undefined || name in tree) throw new Error(`bad field ${name}`);
      if (type === 'm') tree[name] = group(Number(value));
      else if (type === 's') {
        if (/\*(?!2A|21)/.test(value)) throw new Error('bare * in text');
        tree[name] = value.replaceAll('*21', '!').replaceAll('*2A', '*');
      } else if (/^-?\d+(\.\d+)?$/.test(value)) tree[name] = value;
      else throw new Error(`bad number ${value}`);
    }
    if (fields.length !== end) throw new Error('a group ends inside another');
    return tree;
  };
  return group(fields.length);
}

const leaf = (tree: Tree, ...path: string[]): string => {
  const value = path.reduce<string | Tree | undefined>((t, name) => (typeof t === 'object' ? t[name] : undefined), tree);
  if (typeof value !== 'string') throw new Error(`no ${path.join('.')}`);
  return value;
};
const same = (tree: Tree, expected: Tree) => {
  if (JSON.stringify(tree) !== JSON.stringify(expected)) throw new Error(`not what Google sends: ${JSON.stringify(tree)}`);
};

/** The two halves of a feature ID as requests spell them. Answers use `signed`. */
export const unsigned = (fid: string): string[] => fid.split(':').map((hex) => String(BigInt(hex)));
const signed = (ids: readonly string[]) => ids.map((id) => String(BigInt.asIntN(64, BigInt(id))));
export const wire = (body: unknown): string => `)]}'\n${JSON.stringify(body)}`;
const row = (length: number, cells: Record<number, unknown>) => Array.from({ length }, (_, i) => cells[i] ?? null);
const html = (status: number, body: string): Reply => ({ status, body, type: 'text/html' });
const json = (body: unknown): Reply => ({ status: 200, body: wire(body), type: 'application/json' });
const badToken = html(refusedToken.status, refusedToken.body);

const TOKENS = { createitem: '28', deleteitem: '26', create: '27', writeaction: '02' };
const KINDS: Record<number, readonly [List['kind'], code: string]> = {
  1: ['favorites', '2'], 2: ['want-to-go', '3'], 7: ['travel-plans', '5'], 8: ['saved-places', '6'], 4: ['starred', 'none'],
};
export const kindOf = (list: TrueList): List['kind'] => KINDS[list.type]?.[0] ?? 'own';
const codeOf = (list: TrueList) => KINDS[list.type]?.[1] ?? '1';
/** What place answers call a place, and what a star must repeat. */
const addressOf = (fid: string) => `The place, 5% *!off & more, ${fid}`;
/** Built-in lists are named in the language of the request. */
export const nameIn = (list: TrueList, language: string): string =>
  (list.type in KINDS ? `${list.name} (${language})` : list.name);

const owner = [OWNER, 'https://example.com/photo.png', '100000000000000000000'];
const entry = (ids: string[] | null, name: string) =>
  row(16, { 2: name, 3: '', 8: ids ? [[1], ids] : [[1], null, [null, null, 1, 2]], 12: owner });
const PAGE = 500;
const strangers = [entry(null, 'A dropped pin'), ...Array.from({ length: PAGE }, (_, i) => entry(signed(['1', String(i + 1)]), `Another place ${i}`))];

export const trueList = (type: number, id: string, name: string, changed: number, rest: Partial<TrueList> = {}): TrueList =>
  ({ type, id, name, changed, emoji: '', privacy: 1, places: new Map(), others: 0, locked: false, ...rest });

/** Every account has it. The ID is only ours: requests about lists cannot reach it, so none can tell what is in it. */
export const STARRED = trueList(4, 'starred', 'Starred places', 0, { others: Infinity });

export interface State {
  readonly at: number;
  readonly lists: readonly TrueList[];
  /** Changed by another tab, a phone or Google's own menu. */
  readonly elsewhere: boolean;
}

export interface Options {
  readonly lists: readonly TrueList[];
  /** The account's number. Number 0 is the default account, which answers for every number that is not signed in. */
  readonly user?: string;
  /** What the default account holds, if `user` is another one. */
  readonly defaultLists?: readonly TrueList[];
  /** The page's `<html lang>`. Every request must repeat it. */
  readonly language?: string;
  readonly time?: Time;
}

export class FakeGoogle {
  readonly user: string;
  readonly language: string;
  /** What the next requests meet, in order, pages included. After that, `usual`. */
  plans: Plan[] = [];
  usual: Plan = calm;
  /** Set to false, `user` has signed out. The default account answers instead, or nobody: then lists have no IDs. */
  signedIn = true;
  /** HTML that pages show, such as a Save button. */
  content = '';
  /** Requests that Google's own page would never send. */
  readonly violations: string[] = [];
  /** The requests that arrived: 'page', 'place', 'getlist', 'createitem', 'deleteitem', 'create', 'writeaction'. */
  readonly log: string[] = [];
  /** Asked about every request, such as 'getlist <id>'. A no is a violation. */
  allows: (request: string) => boolean = () => true;
  /** Every state of the account, oldest first. */
  readonly history: State[];
  /** The same for the default account, if `user` is another one. */
  readonly defaultHistory: State[];
  readonly #time: Time;
  #serial = 0;
  #expired = 0;

  constructor({ lists, user = '0', defaultLists = [], language = 'en-US', time = realTime }: Options) {
    this.user = user;
    this.language = language;
    this.#time = time;
    this.history = [{ at: -Infinity, lists: [STARRED, ...lists], elsewhere: true }];
    this.defaultHistory = [{ at: -Infinity, lists: [STARRED, ...defaultLists], elsewhere: true }];
  }

  /** What the account holds. Setting it is a change made elsewhere. */
  get lists(): readonly TrueList[] {
    return this.history.at(-1)!.lists;
  }
  set lists(lists: readonly TrueList[]) {
    this.#change(this.history, lists, true);
  }

  list(id: string): TrueList | undefined {
    return this.lists.find((l) => l.id === id);
  }

  has(id: string, fid: string): boolean {
    return this.list(id)?.places.has(unsigned(fid).join()) ?? false;
  }

  /** Whether one getlist answer shows that the place is in the list, or that it is not. Null: neither. */
  shows(id: string, fid: string): boolean | null {
    const list = this.list(id);
    if (!list) return null;
    const index = [...list.places.keys()].indexOf(unsigned(fid).join());
    if (index >= 0 && list.others + index < PAGE) return true;
    return list.others + list.places.size < PAGE ? false : null;
  }

  /** Puts a place in a list, or takes it out, elsewhere. */
  put(id: string, place: Place, member: boolean): void {
    this.lists = this.#with(this.lists, id, place, member);
  }

  #with(lists: readonly TrueList[], id: string, place: Place, member: boolean): TrueList[] {
    return lists.map((list) => {
      if (list.id !== id) return list;
      const places = new Map(list.places);
      const ids = unsigned(place.fid).join();
      if (member) places.set(ids, place);
      else places.delete(ids);
      return { ...list, places, changed: this.#time.now() };
    });
  }

  #change(history: State[], lists: readonly TrueList[], elsewhere: boolean): void {
    history.push({ at: this.#time.now(), lists, elsewhere });
  }

  /** The account that answers a request for number `asked`, and what it holds. Null: nobody is signed in. */
  #account(asked: string | null | undefined): { readonly user: string; readonly history: State[] } | null {
    if (this.signedIn && (asked === this.user || this.user === '0')) return this;
    return this.user === '0' ? null : { user: '0', history: this.defaultHistory };
  }

  /** From now on, every token handed out so far is refused. */
  expireTokens(): void {
    this.#expired = this.#serial;
  }

  /** The inline scripts of a fresh page of account `user`, with new tokens. */
  scripts(user = this.user): string[] {
    const serial = String(++this.#serial).padStart(9, '0');
    return pageScripts.scripts.map((text) =>
      text
        .replace('"QrtxK":"0"', `"QrtxK":"${user}"`)
        .replace('FixtureSession000000000', `FixtureSession${serial}`)
        .replaceAll(/AMAact(\d\d)FixtureTokenNotReal0000000/g, `AMAact$1FixtureTokenNew--${serial}`));
  }

  page(user = this.user): string {
    const scripts = this.scripts(user).map((text) => `<script>${text}</script>`).join('');
    return `<!DOCTYPE html><html lang="${this.language}"><head><meta charset="utf-8">${scripts}</head><body>${this.content}</body></html>`;
  }

  /** The answer to a GET. Null: the connection breaks. It never settles when Google never answers. */
  async handle(url: string): Promise<Reply | null> {
    const { fault, landed, delay, lag, strange } = this.plans.shift() ?? this.usual;
    const lost = fault === 'request lost' || fault === 400 || (fault !== null && fault !== 'answer lost' && !landed);
    await this.#sleep(delay / 2);
    const reply = lost ? badToken : this.#serve(new URL(url), lag);
    await this.#sleep(delay / 2);
    switch (fault) {
      case null: return reply;
      case 'request lost':
      case 'answer lost': return null;
      case 'no answer': return new Promise(() => {});
      case 'half an answer': return { ...reply, status: 200, unfinished: true };
      case 400: return badToken;
      case 'sorry': return { ...html(302, ''), location: 'https://www.google.com/sorry/index?continue=x' };
      case 'strange': return html(200, strange);
      default: return html(fault, '<!DOCTYPE html>');
    }
  }

  #sleep(ms: number): Promise<void> {
    return new Promise((resolve) => this.#time.after(ms, resolve));
  }

  #serve(url: URL, lag: number): Reply {
    const path = /^\/maps\/preview\/(.*)$/.exec(url.pathname)?.[1];
    const request = path?.split('/').at(-1);
    this.log.push(request ?? 'page');
    try {
      if (url.origin !== 'https://www.google.com') throw new Error(`asked ${url.origin}`);
      const asked = url.searchParams.get('authuser') ?? /^\/maps\/u\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1];
      const account = this.#account(asked);
      if (request === undefined) return html(200, this.page(account?.user ?? '0'));
      if (asked !== this.user) this.violations.push(`${request} for account ${asked}`);
      const query = [...url.searchParams.keys()].filter((name) => name !== 'authuser').join();
      const language = url.searchParams.get('hl');
      if (query !== 'hl,gl,pb' || language !== this.language || url.searchParams.get('gl') !== 'us') throw new Error(`query ${url.search}`);
      const pb = readPb(url.searchParams.get('pb')!);
      switch (path) {
        case 'place': return this.#place(pb, lag, account?.history);
        case 'entitylist/getlist': return this.#getlist(pb, account?.history);
        case 'entitylist/createitem': return this.#item(pb, 'createitem', account?.history);
        case 'entitylist/deleteitem': return this.#item(pb, 'deleteitem', account?.history);
        case 'entitylist/create': return this.#create(pb, account?.history);
        case 'placeactions/writeaction': return this.#star(pb, account?.history);
        default: throw new Error(`asked for ${path}`);
      }
    } catch (error) {
      this.violations.push(String(error));
      return badToken;
    }
  }

  #allow(request: string): void {
    if (!this.allows(request)) throw new Error(`nobody asked for ${request}`);
  }

  #accepts(token: string, action: keyof typeof TOKENS): boolean {
    const [, index, serial] = /^AMAact(\d\d)FixtureTokenNew--(\d{9}):1798500000000$/.exec(token) ?? [];
    if (index !== TOKENS[action]) throw new Error(`${action} with token ${token}`);
    return Number(serial) > this.#expired;
  }

  #place(pb: Tree, lag: number, history: State[] | undefined): Reply {
    const fid = leaf(pb, '1m', '1s');
    same(pb, { '1m': { '1s': fid } });
    this.#allow(`place ${fid}`);
    const { lists } = (history ?? this.history).findLast((h) => h.at <= this.#time.now() - lag)!;
    const bare = (type: number, name: string) => row(12, { 0: [type], 1: name, 3: 1, 11: 'x'.repeat(48) });
    const rows = lists.map((l) => (history && l.type !== 4
      ? row(18, {
          0: [l.type, l.id], 1: nameIn(l, this.language), 3: l.privacy, 5: l.places.size + l.others, 10: l.changed,
          11: 'x'.repeat(48), 16: l.emoji, 17: 'https://example.com/',
        })
      : bare(l.type, nameIn(l, this.language))));
    const members = lists.flatMap((l, i) => (history && l.places.has(unsigned(fid).join())
      ? [[rows[i], l.type === 4 ? 'STARRED' : 'FixtureMemberIdNotReal']]
      : []));
    const block = row(23, { 15: members.length ? members : null, 18: rows });
    return json(row(30, { 6: row(200, { 10: fid, 11: 'x', 18: addressOf(fid), 25: block }) }));
  }

  #getlist(pb: Tree, history: State[] | undefined): Reply {
    const id = leaf(pb, '1m', '1s');
    same(pb, { '1m': { '1s': id, '2e': '1', '3m': { '1e': '1' } }, '2e': '2', '3e': '2', '4i': String(PAGE) });
    this.#allow(`getlist ${id}`);
    const list = history?.at(-1)!.lists.find((l) => l.id === id && l.type !== 4);
    if (!list) return json([null, null, [4, id]]);
    const places = [
      ...strangers.slice(0, list.others),
      ...[...list.places].map(([ids, { name }]) => entry(signed(ids.split(',')), name)),
    ].slice(0, PAGE);
    return json([row(21, { 0: [id, Number(codeOf(list)), null, 1, 1], 3: owner, 4: list.name, 8: places.length ? places : null })]);
  }

  #item(pb: Tree, action: 'createitem' | 'deleteitem', history: State[] | undefined): Reply {
    const [id, code] = [leaf(pb, '1m', '1s'), leaf(pb, '1m', '2e')];
    const [lat, lng] = [leaf(pb, '2m', '2m', '6m', '3d'), leaf(pb, '2m', '2m', '6m', '4d')];
    const [hi, cid] = [leaf(pb, '2m', '9m', '2m', '1y'), leaf(pb, '2m', '9m', '2m', '2y')];
    const [name, token] = [leaf(pb, '2m', '3s'), leaf(pb, '4s')];
    const ids = { '1y': hi, '2y': cid };
    same(pb, {
      '1m': { '1s': id, '2e': code, '3m': { '1e': '1' } },
      '2m': { '2m': { '6m': { '3d': lat, '4d': lng }, '7m': ids }, '3s': name, '9m': { '1m': { '1e': '1' }, '2m': ids } },
      '4s': token,
    });
    this.#allow(`${action} ${id} ${hi},${cid} ${lat} ${lng} ${name}`);
    if (!this.#accepts(token, action) || !history) return badToken;
    const { lists } = history.at(-1)!;
    const list = lists.find((l) => l.id === id && l.type !== 4);
    const member = action === 'createitem';
    if (list && code !== codeOf(list)) throw new Error(`list of type ${list.type} sent as ${code}`);
    if (!list && member) return json([null, [4, id]]);
    if (list && list.places.has(`${hi},${cid}`) !== member) {
      if (list.locked && member) return json([null, [7, id]]);
      const fid = [hi, cid].map((n) => `0x${BigInt(n).toString(16)}`).join(':');
      if (!list.locked) this.#change(history, this.#with(lists, id, { fid, lat, lng, name }, member), false);
    }
    return json([[row(13, { 2: name, 3: member ? '' : null, 8: [[1], signed([hi, cid])] })]]);
  }

  #star(pb: Tree, history: State[] | undefined): Reply {
    const [token, fid, to, kei] = [leaf(pb, '1m', '1s'), leaf(pb, '2m', '3m', '1s'), leaf(pb, '2m', '8e'), leaf(pb, '3m', '1s')];
    same(pb, { '1m': { '1s': token }, '2m': { '1e': '1', '3m': { '1s': fid, '2s': addressOf(fid) }, '8e': to }, '3m': { '1s': kei, '7e': '81' } });
    if (to !== '0' && to !== '2') throw new Error(`star ${to}`);
    const ids = unsigned(fid).join();
    this.#allow(`writeaction ${STARRED.id} ${ids} ${to === '0'}`);
    if (!/^FixtureSession\d{9}$/.test(kei)) throw new Error(`kEI ${kei}`);
    if (!this.#accepts(token, 'writeaction') || !history) return badToken;
    const { lists } = history.at(-1)!;
    if (lists.find((l) => l.type === 4)!.places.has(ids) !== (to === '0')) {
      this.#change(history, this.#with(lists, STARRED.id, { fid, lat: '', lng: '', name: '' }, to === '0'), false);
    }
    return json([0, null, [`http://maps.google.com/?cid=${unsigned(fid)[1]}`]]);
  }

  #create(pb: Tree, history: State[] | undefined): Reply {
    const [name, kei, token] = [leaf(pb, '3s'), leaf(pb, '5m', '1s'), leaf(pb, '9s')];
    same(pb, { '3s': name, '5m': { '1s': kei, '7e': '81', '28e': '2' }, '9s': token });
    this.#allow(`create ${name}`);
    if (!/^FixtureSession\d{9}$/.test(kei)) throw new Error(`kEI ${kei}`);
    if (!this.#accepts(token, 'create') || !history) return badToken;
    const id = `new_${history.length}_Fixture`;
    this.#change(history, [...history.at(-1)!.lists, trueList(3, id, name, this.#time.now())], false);
    return json([[[id, 0, null, 1, 1], 0, null, null, '', '', null, null, null, [], null, null, 0]]);
  }
}
