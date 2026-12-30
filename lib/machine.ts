// The picker's whole behavior as one pure function: update(state, event) -> state + effects.
// No DOM, no network, no clock, no randomness. tests/machine.model.test.ts explores this
// exact function exhaustively, so a rule that matters belongs here and not in the view.
//
// THE IDEA
//   A row never tracks "saving", "saved", "removing" or "removed". It holds two booleans:
//   `server`, what Google last confirmed, and `want`, what the user asked for. The screen
//   shows `want`. While they differ and nothing is in flight, one write is issued. Undo,
//   rollback, double clicks and changes of mind all fall out of that one rule.
//
// INVARIANTS (the model checker proves each one, by number)
//   1  At most one write per list is in flight, and writes to one list never overlap.
//   2  Settled means true: with nothing in flight, every row shows what Google held at the last
//      answer that covered it, and a write that "failed" after landing is found by a reload.
//   3  A load that started before a write settled never changes what that write's row shows.
//   4  No silent failure: every failed write is on its row while open, or toasted if closed,
//      unless Google turns out to hold what it asked for. When only a reload can tell, the
//      toast waits for the reload.
//   5  A place that is in a list for any reason other than our own save in this picker leaves
//      it only after a confirmation, because removing it deletes the note Google keeps on it.
//      In doubt it is not ours. A place that left and came back between two answers looks unmoved.
//   6  Undo reverses the newest change that still stands, and never one that failed. A change
//      whose undo failed still stands.
//   7  Closing drops no write the user asked for, except a removal that would have to ask, and
//      nothing re-opens a closed picker.
//   8  Find mode never writes.
//   9  A created list appears once, and receives the place exactly once.
//  10  The cursor is null or a visible row.
//  11  No change stays announced: once it has landed, its time is running. When that is up, that
//      change alone goes quiet, and can still be undone.

import { search } from './search';
import type { Failure, List, ListKey, Place, Snapshot } from './types';

export type Mode = { readonly tag: 'save'; readonly place: Place } | { readonly tag: 'find' };

export interface Row {
  readonly server: boolean;
  readonly want: boolean;
  /** The value being written now, or null. With `failed` set too: a reload is finding out whether it landed. */
  readonly writing: boolean | null;
  readonly failed: Failure | null;
  /** The load sequence number current when this row last settled a write (invariant 3). */
  readonly touched: number;
  /** In the list when its row appeared. Sorts the row, so it never changes. */
  readonly original: boolean;
  /** Google confirmed that the place is in the list because we saved it (invariant 5). */
  readonly ours: boolean;
}

export type Load =
  | { readonly tag: 'loading' }
  | { readonly tag: 'ready' }
  | { readonly tag: 'failed'; readonly why: Failure };

export interface Compose {
  readonly name: string;
  readonly busy: boolean;
  readonly failed: Failure | null;
}

export interface Change {
  readonly key: ListKey;
  /** What undoing it goes back to. */
  readonly to: boolean;
  /** It has been on screen long enough. */
  readonly seen: boolean;
}

export interface State {
  readonly mode: Mode;
  readonly open: boolean;
  readonly load: Load;
  readonly seq: number;
  readonly lists: readonly List[];
  readonly rows: ReadonlyMap<ListKey, Row>;
  readonly query: string;
  readonly cursor: ListKey | null;
  readonly confirm: ListKey | null;
  readonly undo: readonly Change[];
  readonly compose: Compose | null;
}

export type Event =
  | { readonly t: 'loaded'; readonly seq: number; readonly snapshot: Snapshot }
  | { readonly t: 'load-failed'; readonly seq: number; readonly why: Failure }
  /** `already`: Google held the change before we wrote. */
  | { readonly t: 'wrote'; readonly key: ListKey; readonly already: boolean }
  | { readonly t: 'write-failed'; readonly key: ListKey; readonly why: Failure }
  | { readonly t: 'created'; readonly list: List }
  | { readonly t: 'create-failed'; readonly why: Failure }
  | { readonly t: 'seen'; readonly change: Change }
  | { readonly t: 'query'; readonly text: string }
  | { readonly t: 'move'; readonly by: number }
  /** Click or Enter on a row. Without a key: the cursor's row, or compose when nothing matches. */
  | { readonly t: 'activate'; readonly key?: ListKey; readonly newTab?: boolean }
  | { readonly t: 'confirm' }
  /** Escape: closes the innermost thing that is open (confirm, compose, then the picker). */
  | { readonly t: 'back' }
  | { readonly t: 'undo' }
  | { readonly t: 'compose' }
  | { readonly t: 'compose-name'; readonly text: string }
  | { readonly t: 'compose-submit' }
  | { readonly t: 'reload' }
  | { readonly t: 'close' };

export type Effect =
  | { readonly t: 'load'; readonly seq: number }
  | { readonly t: 'write'; readonly key: ListKey; readonly member: boolean }
  | { readonly t: 'create'; readonly name: string }
  | { readonly t: 'open-list'; readonly url: string; readonly newTab: boolean }
  /** Answer with `seen` once the user has had time to read about `change`. */
  | { readonly t: 'linger'; readonly change: Change }
  | { readonly t: 'toast'; readonly list: string; readonly member: boolean; readonly why: Failure };

export type Step = readonly [State, readonly Effect[]];

/** The first visible row the user would add to, or just the first. */
function aim(s: State): State {
  const keys = visible(s);
  return { ...s, cursor: keys.find((key) => !s.rows.get(key)!.want) ?? keys[0] ?? null };
}

const visible = (s: State): readonly ListKey[] =>
  search(s.lists, (key) => s.rows.get(key)!.original, s.query).map((match) => match.list.key);

const fresh = (member: boolean): Row => ({
  server: member, want: member, writing: null, failed: null, touched: 0, original: member, ours: false,
});

/** Only a refusal is Google saying no. After anything else, such as a check that was rate-limited, the write may have landed. */
const unsure = (why: Failure): boolean => why !== 'refused';

const then = ([s, effects]: Step, next: (s: State) => Step): Step => {
  const [after, more] = next(s);
  return [after, [...effects, ...more]];
};

const load = (s: State): Step => [
  { ...s, seq: s.seq + 1, load: { tag: 'loading' } },
  [{ t: 'load', seq: s.seq + 1 }],
];

const close = (s: State): Step => [{ ...s, open: false }, []];

/** Stores a row, and sends its wish if that differs from what Google holds and no write is out. */
function put(s: State, key: ListKey, next: Row): Step {
  const send = next.writing === null && next.want !== next.server;
  const row = send ? { ...next, writing: next.want, failed: null } : next;
  const undo = row.writing === null ? trim(s.undo, key, row.want) : s.undo;
  const confirm = s.confirm === key && !row.want ? null : s.confirm;
  return [
    { ...s, rows: new Map(s.rows).set(key, row), undo, confirm },
    send ? [{ t: 'write', key, member: next.want }] : [],
  ];
}

/** Ends a row's write, now that Google is known to hold `server`. `why` it failed, or null. */
function settle(s: State, key: ListKey, server: boolean, ours: boolean, why: Failure | null): Step {
  const row = s.rows.get(key)!;
  // The user took back a save, but the place is there and may not be ours.
  const ask = row.writing! && server && !row.want && !ours;
  const lost = ask || server !== row.writing;
  const [next, effects] = put(s, key, {
    ...row, server, ours, want: lost ? server : row.want, writing: null, failed: lost ? why : null, touched: s.seq,
  });
  if (s.open) return [ask && s.confirm === null ? { ...next, confirm: key } : next, effects];
  if (!lost || why === null) return [next, effects];
  const list = s.lists.find((l) => l.key === key)!.name;
  return [next, [...effects, { t: 'toast', list, member: !server, why }]];
}

// An undone change stays in `undo` until its undo lands, so that it stands again if the undo
// fails. Until then its row already shows `to`, which is also how a failed change looks.
export const standing = (s: State) => s.undo.findLast((u) => s.rows.get(u.key)!.want !== u.to);

/** The change on screen, if Google holds it. */
function landed(s: State): Change | undefined {
  const last = standing(s);
  return last && s.open && s.rows.get(last.key)!.writing === null ? last : undefined;
}

/** Drops the newest change to `key` if the row shows what it was before that change. */
function trim(undo: State['undo'], key: ListKey, shown: boolean): State['undo'] {
  const i = undo.findLastIndex((u) => u.key === key);
  return undo[i]?.to === shown ? undo.toSpliced(i, 1) : undo;
}

/** Flips a row, or asks first if that takes out a place we did not put there. */
function turn(s: State, key: ListKey, isUndo: boolean): Step {
  const { want, server, ours } = s.rows.get(key)!;
  return want && server && !ours ? [{ ...s, confirm: key }, []] : flip(s, key, isUndo);
}

function flip(s: State, key: ListKey, isUndo: boolean): Step {
  const row = s.rows.get(key)!;
  const undo = trim(s.undo, key, row.want);
  return put(
    { ...s, undo: isUndo ? undo : [...undo, { key, to: row.want, seen: false }] },
    key,
    { ...row, want: !row.want },
  );
}

function loaded(s: State, { lists, memberOf }: Snapshot): Step {
  // Lists already shown keep their place, and stay even if this answer lacks them: a list
  // created after the snapshot was taken is not in it.
  const added = lists.filter((list) => !s.rows.has(list.key));
  let step: Step = [
    {
      ...s,
      load: { tag: 'ready' },
      lists: [...s.lists, ...added],
      rows: new Map([...s.rows, ...added.map((l) => [l.key, fresh(memberOf.has(l.key))] as const)]),
    },
    [],
  ];
  for (const [key, row] of s.rows) {
    if (row.touched >= s.seq) continue;
    const server = memberOf.has(key);
    const ours = row.ours && server;
    step = then(step, (now) => {
      if (row.writing === null) {
        return put(now, key, { ...row, server, ours, want: server, failed: server === row.want ? row.failed : null });
      }
      // Still in flight: if Google says no, this is what it holds.
      if (row.failed === null) return put(now, key, { ...row, server, ours });
      return settle(now, key, server, ours, row.failed);
    });
  }
  return then(step, (now) => [now.cursor === null ? aim(now) : now, []]);
}

function loadFailed(s: State, why: Failure): Step {
  let step: Step = [{ ...s, load: { tag: 'failed', why } }, []];
  for (const [key, row] of s.rows) {
    if (row.writing !== null && row.failed !== null) {
      step = then(step, (now) => settle(now, key, row.server, row.ours, row.failed));
    }
  }
  return step;
}

function writeFailed(s: State, key: ListKey, why: Failure): Step {
  const row = s.rows.get(key)!;
  // Without a good load since the last doubt, `server` may be stale too, so a plain no is not enough.
  if (!unsure(why) && s.load.tag === 'ready') return settle(s, key, row.server, row.ours, why);
  return load({ ...s, rows: new Map(s.rows).set(key, { ...row, ours: false, failed: why }) });
}

function created(s: State, list: List): Step {
  // A reload may have shown it already.
  const next: State = s.rows.has(list.key)
    ? { ...s, compose: null }
    : { ...s, compose: null, lists: [list, ...s.lists], rows: new Map(s.rows).set(list.key, fresh(false)) };
  const step: Step = next.rows.get(list.key)!.want ? [next, []] : flip(next, list.key, false);
  return then(step, (now) => [now.cursor === null ? aim(now) : now, []]);
}

function createFailed(s: State, why: Failure): Step {
  const { name } = s.compose!;
  if (!s.open) return [{ ...s, compose: null }, [{ t: 'toast', list: name, member: true, why }]];
  const next: State = { ...s, compose: { name, busy: false, failed: why } };
  // If it was created after all, the reload shows it before the user makes a second one.
  return unsure(why) ? load(next) : [next, []];
}

/** Google takes 40 characters. The cut must not leave half a surrogate pair. */
const clip = (name: string): string => name.slice(0, 40).replace(/[\uD800-\uDBFF]$/, '');

const compose = (s: State): State =>
  s.mode.tag === 'find' || s.compose
    ? s
    : { ...s, compose: { name: clip(s.query.trim()), busy: false, failed: null } };

function activate(s: State, key: ListKey | null, newTab: boolean): Step {
  // Until the lists are in, "no match" means nothing.
  if (key === null) return [s.load.tag === 'ready' ? compose(s) : s, []];
  if (s.mode.tag === 'find' || newTab) {
    const { url } = s.lists.find((l) => l.key === key)!;
    return then(newTab ? [s, []] : close(s), (now) => [now, [{ t: 'open-list', url, newTab }]]);
  }
  return turn(s, key, false);
}

function undo(s: State): Step {
  const last = standing(s);
  return last ? turn(s, last.key, true) : [s, []];
}

export function init(mode: Mode): Step {
  return load({
    mode, open: true, load: { tag: 'loading' }, seq: 0, lists: [], rows: new Map(),
    query: '', cursor: null, confirm: null, undo: [], compose: null,
  });
}

export function update(s: State, e: Event): Step {
  const [next, effects] = step(s, e);
  const change = landed(next);
  return [next, change && !change.seen && change !== landed(s) ? [...effects, { t: 'linger', change }] : effects];
}

function step(s: State, e: Event): Step {
  switch (e.t) {
    case 'loaded': return e.seq === s.seq ? loaded(s, e.snapshot) : [s, []];
    case 'load-failed': return e.seq === s.seq ? loadFailed(s, e.why) : [s, []];
    case 'wrote': {
      const member = s.rows.get(e.key)!.writing!;
      return settle(s, e.key, member, member && !e.already, null);
    }
    case 'write-failed': return writeFailed(s, e.key, e.why);
    case 'created': return created(s, e.list);
    case 'create-failed': return createFailed(s, e.why);
    case 'seen': return [{ ...s, undo: s.undo.map((u) => (u === e.change ? { ...u, seen: true } : u)) }, []];
    default: return s.open ? act(s, { ...s, confirm: null }, e) : [s, []];
  }
}

type Answer = 'loaded' | 'load-failed' | 'wrote' | 'write-failed' | 'created' | 'create-failed' | 'seen';

/** What the user does. Doing anything else answers an open confirmation with no, hence `calm`. */
function act(s: State, calm: State, e: Exclude<Event, { t: Answer }>): Step {
  switch (e.t) {
    case 'query': return [aim({ ...calm, query: e.text }), []];
    case 'move': {
      const keys = visible(s);
      const to = Math.max(0, Math.min(keys.length - 1, keys.indexOf(s.cursor!) + e.by));
      return [{ ...calm, cursor: keys[to] ?? null }, []];
    }
    case 'activate': return activate(calm, e.key ?? s.cursor, e.newTab ?? false);
    case 'confirm':
      if (s.confirm === null) return [s, []];
      // Removing it again right after putting it back takes back the putting back.
      return flip(calm, s.confirm, standing(s)?.key === s.confirm);
    case 'back':
      if (s.confirm !== null) return [calm, []];
      // A list being created cannot be called back, so its form does not hold the picker open.
      return s.compose && !s.compose.busy ? [{ ...s, compose: null }, []] : close(s);
    case 'undo': return undo(calm);
    case 'compose': return [compose(calm), []];
    case 'compose-name':
      return [s.compose && !s.compose.busy ? { ...calm, compose: { name: clip(e.text), busy: false, failed: null } } : s, []];
    case 'compose-submit': {
      const name = s.compose?.name.trim();
      if (!name || s.compose?.busy) return [s, []];
      return [{ ...calm, compose: { name, busy: true, failed: null } }, [{ t: 'create', name }]];
    }
    case 'reload': return s.load.tag === 'loading' ? [calm, []] : load(calm);
    case 'close': return close(s);
  }
}
