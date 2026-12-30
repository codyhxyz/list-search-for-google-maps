// How Google Maps spells things: architecture/maps-api.md as pure functions.

import { MapsError, type List, type ListKey, type Place } from '../types';

/** By the type number Google answers with: our name, and the other number that writes want. Your own lists have 3. */
const TYPES: Readonly<Record<number, readonly [kind: List['kind'], code: number]>> = {
  1: ['favorites', 2],
  2: ['want-to-go', 3],
  7: ['travel-plans', 5],
  8: ['saved-places', 6],
};
const TOKENS = { createitem: 28, deleteitem: 26, create: 27 } as const;
export type Action = keyof typeof TOKENS;
export type Answer = { readonly status: number; readonly text: string };
/** What a page's scripts give for writing. */
export type Keys = { readonly kei: string | undefined; readonly tokens: unknown };

export function need(ok: boolean, what: string): asserts ok {
  if (!ok) throw new MapsError('changed', what);
}

export const at = (value: unknown, ...path: readonly number[]): unknown =>
  path.reduce((inner, i) => (Array.isArray(inner) ? inner[i] : undefined), value);

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new MapsError('changed', 'not JSON');
  }
}

export function readBody({ status, text }: Answer): unknown {
  need(status === 200 && text.startsWith(")]}'\n"), `HTTP ${status}, or no )]}' at the start`);
  return json(text.slice(5));
}

/** The account the page belongs to, unless its URL names another one. */
export function readUser(scripts: string, url: string): string {
  const user = /"QrtxK":"(\d+)"/.exec(scripts)?.[1];
  const inUrl = /^\/maps\/u\/(\d+)(?:\/|$)/.exec(new URL(url).pathname)?.[1] ?? user;
  need(user !== undefined && inUrl === user, 'no certain account');
  return user;
}

export function readKeys(scripts: string): Keys {
  const [, text] = /APP_OPTIONS=(\[[^]*)/.exec(scripts) ?? [];
  let depth = 0;
  for (const { 0: piece, index } of text?.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"|[[\]]/g) ?? []) {
    if (piece === '[') depth++;
    if (piece === ']' && --depth === 0) {
      return { kei: /kEI='([^']+)'/.exec(scripts)?.[1], tokens: at(json(text!.slice(0, index + 1)), 28) };
    }
  }
  throw new MapsError('changed', 'no APP_OPTIONS');
}

const encode = (text: string): string =>
  encodeURIComponent(text.replaceAll('*', '*2A').replaceAll('!', '*21')).replaceAll('%20', '+');

function token({ tokens }: Keys, action: Action): string {
  const value = at(tokens, TOKENS[action]);
  need(typeof value === 'string' && /^.{34}:\d{13}$/.test(value), `no token for ${action}`);
  return encode(value);
}

const idOf = (key: ListKey): string => key.slice(2);
const pair = (fid: string): string[] => fid.split(':').map((hex) => String(BigInt(hex)));

export const getlistPb = (key: ListKey): string => `!1m4!1s${encode(idOf(key))}!2e1!3m1!1e1!2e2!3e2!4i500`;

export function writePb({ fid, lat, lng, name }: Place, key: ListKey, action: Action, keys: Keys): string {
  const [hi, cid] = pair(fid);
  const ids = `m2!1y${hi}!2y${cid}`;
  return `!1m4!1s${encode(idOf(key))}!2e${key[0]}!3m1!1e1` +
    `!2m14!2m6!6m2!3d${lat}!4d${lng}!7${ids}!3s${encode(name)}!9m5!1m1!1e1!2${ids}!4s${token(keys, action)}`;
}

export function createPb(name: string, keys: Keys): string {
  need(keys.kei !== undefined, 'no kEI');
  return `!3s${encode(name)}!5m3!1s${encode(keys.kei)}!7e81!28e2!9s${token(keys, 'create')}`;
}

/** Null without an ID: such a list cannot be written. */
function identify(type: unknown, id: unknown, user: string): Pick<List, 'key' | 'kind' | 'url'> | null {
  need(typeof type === 'number', 'list without a type');
  if (id === null || id === undefined) return null;
  need(typeof id === 'string' && id !== '', 'list ID');
  // Types nobody has seen yet, perhaps followed lists. If Google refuses such a write, its row says so.
  const [kind, code] = TYPES[type] ?? ['own', 1];
  const url = `https://www.google.com/maps/placelists/list/${encodeURIComponent(id)}`;
  return { kind, key: `${code}:${id}` as ListKey, url: user === '0' ? url : `${url}?authuser=${user}` };
}

export function readPlace(body: unknown, user: string): { lists: List[]; memberOf: Set<ListKey> } {
  const rows = at(body, 6, 25, 18);
  const entries = at(body, 6, 25, 15);
  need(Array.isArray(rows) && (entries === null || Array.isArray(entries)), 'no lists or no membership');
  const lists = rows.flatMap((row: unknown) => {
    const known = identify(at(row, 0, 0), at(row, 0, 1), user);
    if (!known) return [];
    const [name, privacy, count, changed, emoji] = [1, 3, 5, 10, 16].map((i) => at(row, i));
    need(typeof name === 'string' && typeof emoji === 'string' && typeof changed === 'number', 'name, emoji or time of a list');
    need(typeof privacy === 'number' && (typeof count === 'number' || count === null), 'privacy or count of a list');
    return [{ changed, list: { ...known, name, count, emoji: emoji || null, shared: privacy !== 1 } }];
  });
  if (!lists.length) throw new MapsError('signed-out', 'no list has an ID');
  return {
    lists: lists.sort((a, b) => b.changed - a.changed).map(({ list }) => list),
    memberOf: new Set(entries?.flatMap((e: unknown) => identify(at(e, 0, 0, 0), at(e, 0, 0, 1), user)?.key ?? [])),
  };
}

/** Whether a getlist answer holds the place. Null: it may be past the first 500. Undefined: there is no such list. */
export function readMember(body: unknown, key: ListKey, fid: string): boolean | null | undefined {
  if (at(body, 0) === null && Array.isArray(at(body, 2))) return undefined;
  const places = at(body, 0, 8) ?? [];
  need(at(body, 0, 0, 0) === idOf(key) && Array.isArray(places), 'getlist');
  const found = places.some((place: unknown) => {
    const ids = at(place, 8, 1) ?? null;
    // A dropped pin has no ID.
    if (ids === null && Array.isArray(at(place, 8))) return false;
    const [, hi, cid] = /^\["(-?\d+)","(-?\d+)"\]$/.exec(JSON.stringify(ids)) ?? [];
    need(hi !== undefined && cid !== undefined, 'place ID in a list');
    return [hi, cid].map((id) => BigInt.asUintN(64, BigInt(id))).join() === pair(fid).join();
  });
  return found || (places.length < 500 ? false : null);
}

export function readCreated(body: unknown, name: string, user: string): List {
  const known = identify(3, at(body, 0, 0, 0), user);
  need(known !== null, 'created list');
  return { ...known, name, count: 0, emoji: null, shared: false };
}
