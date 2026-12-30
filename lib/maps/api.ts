import { MapsError, type List, type ListKey, type MapsApi, type Place } from '../types';
import * as google from './protocol';
import { at, need } from './protocol';

const TIMEOUT = 10_000;
/** How long after a write Google's place answer is not believed. It lagged by up to 16.3 s. */
const LAG = 30_000;
const TOKENS_LAST = 5 * 60_000;
/** The Ferry Building in San Francisco. The lists come with any place Google knows. */
const LANDMARK = '0x808580668e8f3159:0x6cf7a313d6a53ec7';

/** A place in a list, once we were asked to write it. */
interface Row {
  readonly fid: string;
  readonly key: ListKey;
  /** The last write, running or over. */
  turn: Promise<boolean>;
  at: number;
  /**
   * What it left behind, for Starred and for lists of 500 or more places, where getlist cannot tell. Null after
   * an unclear answer: then a load shows Google's place answer, which can be up to 16 seconds out of date.
   */
  member: boolean | null;
}

/** @param page read on every call: at document_start Google's scripts are not there yet */
export function createMapsApi(page: Document, fetcher: typeof fetch, now: () => number = Date.now): MapsApi {
  const rows = new Map<string, Row>();
  const created: { readonly list: List; readonly at: number }[] = [];
  let tokens: { readonly at: number; readonly keys: Promise<google.Keys> } | undefined;

  function account(): string {
    need(page.documentElement.lang !== '', 'page without a language');
    const scripts = Array.from(page.querySelectorAll('script:not([src])'), (s) => s.textContent);
    return google.readUser(scripts.join('\n'), page.URL);
  }

  async function get(path: string, pb?: string): Promise<google.Answer> {
    const offline = (error: unknown): never => { throw new MapsError('offline', `${path}: ${error}`); };
    // In the page's language, so that built-in lists keep the names the user knows.
    const query = pb === undefined ? '' : `&hl=${encodeURIComponent(page.documentElement.lang)}&gl=us&pb=${pb}`;
    // no-store: saving, removing and saving again sends the same URL twice.
    const init = { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT) } as const;
    const response = await fetcher(`https://www.google.com/maps${path}?authuser=${account()}${query}`, init).catch(offline);
    if (response.status === 429 || /^https:\/\/[^/]+\/sorry\//.test(response.url)) throw new MapsError('rate-limited', path);
    return { status: response.status, text: await response.text().catch(offline) };
  }

  const getlist = async ({ fid, key }: Row) => key === google.STARRED ? null :
    google.readMember(google.readBody(await get('/preview/entitylist/getlist', google.getlistPb(key))), key, fid);

  /** New tokens, and the proof that this account is still there. If it has signed out, Google serves the default one. */
  function renew(): Promise<google.Keys> {
    const keys = get('').then(({ status, text }) => {
      need(status === 200 && google.readUser(text, page.URL) === account(), 'this account has signed out');
      return google.readKeys(text);
    });
    keys.catch(() => {}); // The next write asks again.
    tokens = { at: now(), keys };
    return keys;
  }

  async function send(action: google.Action, pb: string): Promise<unknown> {
    const answer = await get(`/preview/${action}`, pb);
    if (answer.status === 400) tokens = undefined;
    return google.readBody(answer);
  }

  async function write(row: Row, place: Place, member: boolean): Promise<boolean> {
    const remember = (held: boolean | null) => Object.assign(row, { at: now(), member: held });
    // Saving again might wipe the note, and undoing that save would remove what we never added.
    const before = await getlist(row);
    if (before === undefined) throw new MapsError('refused', 'no such list');
    if (before === member) {
      remember(member);
      return true;
    }
    const keys = await (tokens && tokens.at > now() - TOKENS_LAST ? tokens.keys.catch(renew) : renew());
    const action = member ? 'entitylist/createitem' : 'entitylist/deleteitem';
    const answer = await send(action, google.writePb(place, row.key, action, keys)).catch((error: MapsError) => error);
    if (member && at(answer, 0) === null && Array.isArray(at(answer, 1))) throw new MapsError('refused', action);
    const normal = typeof at(answer, 0, 0, 2) === 'string';
    remember(normal ? member : null);
    if (member && normal) return false;

    const unclear = normal ? null : answer instanceof MapsError ? answer : new MapsError('changed', action);
    const after = await getlist(row).catch((error: MapsError) => { throw unclear ?? error; });
    if ((after ?? row.member) !== member) throw unclear ?? new MapsError('refused', action);
    return false;
  }

  async function star(row: Row, member: boolean): Promise<boolean> {
    // New tokens, as for a new list: there is no list ID that a wrong account would refuse.
    const [keys, place] = await Promise.all([renew(), get('/preview/place', google.placePb(row.fid)).then(google.readBody)]);
    const pb = google.starPb(place, row.fid, member, keys);
    row.member = null;
    const answer = await send('placeactions/writeaction', pb);
    need(at(answer, 0) === 0 && typeof at(answer, 2, 0) === 'string', 'writeaction');
    Object.assign(row, { at: now(), member });
    return false;
  }

  return {
    async load(place) {
      const started = now();
      const recent = (memory: { readonly at: number }) => memory.at > started - LAG;
      const ours = [...rows.values()].filter((row) => row.fid === place?.fid);
      const reading = get('/preview/place', google.placePb(place?.fid ?? LANDMARK));
      // Never tokens older than these lists: if the account has signed out since, the lists are the default account's.
      void renew();
      const checking = Promise.allSettled(ours.map((row) => row.turn)).then(() =>
        Promise.all(ours.filter(recent).map(async (row) => [row.key, (await getlist(row)) ?? row.member] as const)));
      const [body, checked] = await Promise.all([reading.then(google.readBody), checking]);
      const answer = google.readPlace(body, account());
      const missing = created.filter((c) => recent(c) && !answer.lists.some(({ key }) => key === c.list.key));
      const lists = [...missing.map((c) => c.list), ...answer.lists];
      const held = new Map(checked);
      const memberOf = lists.map(({ key }) => key).filter((key) => place && (held.get(key) ?? answer.memberOf.has(key)));
      return { lists, memberOf: new Set(memberOf) };
    },

    write(place, key, member) {
      const id = `${place.fid} ${key}`;
      const row = rows.get(id) ?? { fid: place.fid, key, turn: Promise.resolve(true), at: -Infinity, member: null };
      rows.set(id, row);
      // One at a time, so a removal cannot overtake the save before it.
      row.turn = row.turn.catch(() => true).then(() => (key === google.STARRED ? star(row, member) : write(row, place, member)));
      return row.turn;
    },

    async create(name) {
      // Always new tokens: a wrong account refuses a list ID it does not have, but would take a new list.
      const answer = await send('entitylist/create', google.createPb(name, await renew()));
      const list = google.readCreated(answer, name, account());
      created.unshift({ list, at: now() });
      return list;
    },
  };
}
