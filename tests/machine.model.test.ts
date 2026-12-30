// Explores the real `update` breadth-first over every interleaving of user events and
// answers from a model of Google, and checks the invariants of lib/machine.ts, by number,
// after every single step. Nothing limits how many events a run has: a configuration bounds
// only how many changes can be undoable at once, and the search ends when no new state is left.

import fc from 'fast-check';
import { expect, test, vi } from 'vitest';
import * as machine from '../lib/machine';
import type { Change as Undoable, Effect, Event, Mode, Row, State } from '../lib/machine';
import type { Failure, List, ListKey } from '../lib/types';

vi.mock('../lib/search', () => ({
  search: (lists: readonly List[], first: (key: ListKey) => boolean, query: string) =>
    matching(lists, first, query).map((list) => ({ list, marks: [] })),
}));

const matching = (lists: readonly List[], first: (key: ListKey) => boolean, query: string) => {
  const hits = lists.filter((list) => list.name.includes(query));
  return [...hits.filter((l) => first(l.key)), ...hits.filter((l) => !first(l.key))];
};

// ── The world ───────────────────────────────────────────────────────────────────────────

interface Config {
  readonly mode?: 'save' | 'find';
  /** One letter per list: upper case if it holds the place before the picker opens. */
  readonly lists: string;
  /** How many lists Google will create. */
  readonly creates?: number;
  readonly failures?: readonly Failure[];
  /** User events on offer besides activating a row, which always is. */
  readonly user: readonly Event['t'][];
  readonly queries?: readonly string[];
  /** How many lists the user changes elsewhere, such as on a phone, each once and at any moment. */
  readonly outside?: number;
  /** The time that a change is announced for can run out. Without this, invariant 11 is not checked. */
  readonly clock?: true;
  /** The one bound on what can pile up: undoable changes. */
  readonly undo: number;
}

/** Sets of lists are bit masks. A snapshot is the lists that exist and those with the place. */
interface Snap { readonly made: number; readonly has: number }
interface Write { readonly k: number; readonly member: boolean; readonly applied: boolean; readonly already: boolean }
interface Load {
  /** What Google held at any moment since the request: it may answer with any of them. */
  readonly snaps: readonly Snap[];
  /** Lists whose write was answered since the request. */
  readonly settled: number;
}
interface Change { readonly k: number; readonly set: boolean; readonly undoing: boolean }

interface World {
  readonly s: State;
  readonly google: Snap;
  readonly writes: readonly Write[];
  /** The newest one, if unanswered. Older ones may still answer at any time, which must do nothing. */
  readonly load: Load | null;
  readonly create: { readonly name: string; readonly applied: boolean } | null;
  /** The changes whose time is running. */
  readonly timers: readonly Undoable[];
  // What an observer remembers, kept apart from the machine's own bookkeeping.
  /** Every change the user made that still stands or is being undone, oldest first. */
  readonly changes: readonly Change[];
  /** Per list, what the user last asked for and has not been told failed. */
  readonly wish: readonly (boolean | null)[];
  /** Per list, a failed write that waits for a reload to tell what Google holds. */
  readonly lost: readonly ({ readonly member: boolean; readonly why: Failure } | null)[];
  /** The lists changed elsewhere, and those that now hold the place though no save of ours put it there. */
  readonly outside: number;
  readonly foreign: number;
  /** What Google's answers have told: the lists with the place, and those where it is surely our doing. */
  readonly told: number;
  readonly ours: number;
}

interface Move {
  readonly label: string;
  /** Google acting on its own, before the machine hears about it. */
  readonly world: World;
  readonly event?: Event;
  readonly snap?: Snap;
  readonly write?: Write;
  /** The answer to a load that a newer one has replaced. */
  readonly outdated?: true;
}

type Machine = Pick<typeof machine, 'init' | 'update'>;

const IDS = 'abcdef';
const keyOf = (k: number) => IDS[k] as ListKey;
const indexOf = (key: ListKey) => IDS.indexOf(key);
const bit = (mask: number, k: number) => ((mask >> k) & 1) === 1;
const withBit = (mask: number, k: number, on: boolean) => (on ? mask | (1 << k) : mask & ~(1 << k));
const replace = <T>(xs: readonly T[], i: number, x: T) => xs.map((old, j) => (j === i ? x : old));
const without = <T>(xs: readonly T[], x: T) => xs.filter((other) => other !== x);

/** Lists are named after their letter; one that gets created is called `z` plus its letter. */
const listOf = (k: number, cfg: Config): List => ({
  key: keyOf(k), name: (k < cfg.lists.length ? '' : 'z') + IDS[k], count: null, kind: 'own', emoji: null, shared: false, url: `/${IDS[k]}`,
});

const UNSURE: readonly Failure[] = ['offline', 'changed', 'rate-limited', 'signed-out'];
const place = { fid: '0x1:0x2', lat: '1', lng: '2', name: 'Cafe' };

function hold(w: World, google: Snap): World {
  const same = (a: Snap) => a.made === google.made && a.has === google.has;
  const { load } = w;
  return { ...w, google, load: load && (load.snaps.some(same) ? load : { ...load, snaps: [...load.snaps, google] }) };
}

const visibleKeys = (s: State) =>
  matching(s.lists, (key) => s.rows.get(key)!.original, s.query).map((l) => l.key);

function userEvents(s: State, cfg: Config): Event[] {
  const on = (t: Event['t']) => cfg.user.includes(t);
  const events: Event[] = visibleKeys(s).map((key) => ({ t: 'activate', key }));
  if (on('activate')) {
    events.push({ t: 'activate' }, { t: 'activate', newTab: true });
    events.push(...visibleKeys(s).map((key): Event => ({ t: 'activate', key, newTab: true })));
  }
  if (on('move')) events.push({ t: 'move', by: 1 }, { t: 'move', by: -1 });
  if (on('compose-name')) events.push({ t: 'compose-name', text: ' z ' });
  for (const text of cfg.queries ?? []) events.push({ t: 'query', text });
  for (const t of ['confirm', 'back', 'undo', 'compose', 'compose-submit', 'reload', 'close'] as const) {
    if (on(t)) events.push({ t });
  }
  return events;
}

function moves(w: World, cfg: Config): Move[] {
  const out: Move[] = [];
  const failures = cfg.failures ?? ['offline', 'refused'];
  for (const event of userEvents(w.s, cfg)) out.push({ label: `user: ${JSON.stringify(event)}`, world: w, event });
  if (cfg.clock) for (const change of w.timers) out.push({ label: `clock: ${change.key} was up long enough`, world: w, event: { t: 'seen', change } });
  for (const write of w.writes) {
    const { k, member, applied, already } = write;
    const key = keyOf(k);
    const what = `${member ? 'add to' : 'remove from'} ${key}`;
    const load = w.load && { ...w.load, settled: withBit(w.load.settled, k, true) };
    const done = { ...w, load, writes: without(w.writes, write) };
    if (applied) {
      const label = `google: confirms ${what}${already ? ', which it already held' : ''}`;
      out.push({ label, world: done, event: { t: 'wrote', key, already }, write });
    } else {
      const writes = replace(w.writes, w.writes.indexOf(write), { ...write, applied: true, already: bit(w.google.has, k) === member });
      const at = { ...w, writes, foreign: member ? w.foreign : withBit(w.foreign, k, false) };
      out.push({ label: `google: applies ${what}`, world: hold(at, { ...w.google, has: withBit(w.google.has, k, member) }) });
    }
    for (const why of failures) {
      if (applied && !UNSURE.includes(why)) continue;
      const label = `google: ${what} fails, ${why}${applied ? ' (but it was applied)' : ''}`;
      out.push({ label, world: done, event: { t: 'write-failed', key, why }, write });
    }
  }
  const { seq } = w.s;
  const answer = ({ made, has }: Snap): Event => {
    const ks = [...IDS].map((_, k) => k).filter((k) => bit(made, k));
    return { t: 'loaded', seq, snapshot: { lists: ks.map((k) => listOf(k, cfg)), memberOf: new Set(ks.filter((k) => bit(has, k)).map(keyOf)) } };
  };
  if (w.load) {
    const world = { ...w, load: null };
    for (const snap of w.load.snaps) {
      const held = [...IDS].filter((_, k) => bit(snap.has, k));
      out.push({ label: `google: load ${seq} answers in=${held}`, world, event: answer(snap), snap });
    }
    // A load fails the same way whatever the reason, so one reason is enough.
    out.push({ label: `google: load ${seq} fails`, world, event: { t: 'load-failed', seq, why: 'offline' } });
  }
  if (seq > 1) {
    const event = { ...answer({ made: w.google.made, has: ~w.google.has }), seq: seq - 1 } as Event;
    out.push({ label: `google: load ${seq - 1} answers too late`, world: w, event, outdated: true });
    out.push({ label: `google: load ${seq - 1} fails too late`, world: w, event: { t: 'load-failed', seq: seq - 1, why: 'offline' }, outdated: true });
  }
  if (w.create) {
    const k = Math.log2(w.google.made + 1);
    if (!w.create.applied && k < cfg.lists.length + (cfg.creates ?? 0)) {
      const at = { ...w, create: { ...w.create, applied: true } };
      out.push({ label: `google: creates list ${keyOf(k)}`, world: hold(at, { ...w.google, made: withBit(w.google.made, k, true) }) });
    }
    const done = { ...w, create: null };
    if (w.create.applied) out.push({ label: `google: confirms new list ${keyOf(k - 1)}`, world: done, event: { t: 'created', list: listOf(k - 1, cfg) } });
    for (const why of failures) {
      if (w.create.applied && !UNSURE.includes(why)) continue;
      const label = `google: create fails, ${why}${w.create.applied ? ' (but it was created)' : ''}`;
      out.push({ label, world: done, event: { t: 'create-failed', why } });
    }
  }
  for (let k = 0; bit(w.google.made, k); k++) {
    if (bit(w.outside, k) || [...IDS].filter((_, i) => bit(w.outside, i)).length >= (cfg.outside ?? 0)) continue;
    const member = !bit(w.google.has, k);
    const at = { ...w, outside: withBit(w.outside, k, true), foreign: withBit(w.foreign, k, member) };
    out.push({ label: `elsewhere: ${member ? 'added to' : 'removed from'} ${keyOf(k)}`, world: hold(at, { ...w.google, has: withBit(w.google.has, k, member) }) });
  }
  return out;
}

// ── The rules ───────────────────────────────────────────────────────────────────────────

/** Invariant 0 is the plain meaning of an event: what a click does, what a list opens. */
class Violation extends Error {
  constructor(readonly invariant: number, message: string) {
    super(`invariant ${invariant}: ${message}`);
  }
}
function must(ok: boolean, invariant: number, message: string): asserts ok {
  if (!ok) throw new Violation(invariant, message);
}

type Asked = { readonly k: number; readonly to: boolean; readonly undo: boolean } | { readonly ask: number } | null;

/** What the product says an event should do to the rows, worked out without the machine's help. */
function asked(w: World, e: Event): Asked {
  const { s } = w;
  if (!s.open && e.t !== 'created') return null;
  const set = (k: number, to: boolean, undo: boolean): Asked =>
    !to && bit(w.told & ~w.ours, k) && e.t !== 'confirm' ? { ask: k } : { k, to, undo };
  const newest = w.changes.findLast((c) => !c.undoing);
  switch (e.t) {
    case 'activate': {
      const key = e.key ?? s.cursor;
      return s.mode.tag === 'find' || e.newTab || key === null ? null : set(indexOf(key), !s.rows.get(key)!.want, false);
    }
    case 'confirm': {
      if (s.confirm === null) return null;
      const k = indexOf(s.confirm);
      // Taking the place out again right after putting it back is the same as undoing that.
      return set(k, false, newest?.k === k && newest.set);
    }
    case 'undo': return newest ? set(newest.k, !newest.set, true) : null;
    case 'created': return s.rows.get(e.list.key)?.want ? null : set(indexOf(e.list.key), true, false);
    default: return null;
  }
}

const NOT_THE_USER: readonly Event['t'][] = ['loaded', 'load-failed', 'wrote', 'write-failed', 'created', 'create-failed', 'seen'];
const wants = (s: State) => s.lists.map((l) => `${l.key}${s.rows.get(l.key)!.want ? '+' : '-'}`).sort().join(' ');

/** Runs one move through the machine and returns the next world, or throws a Violation. */
function step(w: World, move: Move, cfg: Config, update: Machine['update']): World {
  const e = move.event;
  if (!e) return move.world;
  const before = w.s;
  const [s, effects] = update(before, e);
  if (move.outdated) {
    must(!effects.length && sameState(s, before), 3, 'believed an outdated load');
    return w;
  }
  const fromUser = !NOT_THE_USER.includes(e.t);
  const row = (k: number): Row | undefined => s.rows.get(keyOf(k));
  const is = <T extends Effect['t']>(t: T) => effects.filter((x): x is Extract<Effect, { t: T }> => x.t === t);
  const sent = (k: number) => is('write').some((x) => x.key === keyOf(k));
  const toasted = (k: number, member: boolean, why: Failure) =>
    is('toast').some((x) => x.list === listOf(k, cfg).name && x.member === member && x.why === why);

  let { writes, load, create } = move.world;
  let { changes, told, ours } = w;
  const wish = [...w.wish];
  const lost = [...w.lost];

  // 7, 8, 4: things no event may do.
  must(before.open || !s.open, 7, 'a closed picker opened again');
  if (!before.open && fromUser) must(!effects.length && sameState(s, before), 7, 'a closed picker reacted to the user');
  if (before.mode.tag === 'find') must(!is('write').length && !is('create').length, 8, 'find mode wrote');
  must(!is('toast').length || !s.open, 4, 'toasted while the picker is open');

  // 9: every list once. Rows do not move: old lists keep their order, a created one goes on top.
  const order = s.lists.map((l) => l.key);
  const old = before.lists.map((l) => l.key);
  must(new Set(order).size === order.length && order.length === s.rows.size, 9, `lists on screen: ${order}`);
  const top = e.t === 'created' && !before.rows.has(e.list.key) ? [e.list.key] : [];
  must([...top, ...old].every((key, i) => order[i] === key), 9, `rows moved from ${old} to ${order}`);
  for (const [key, r] of s.rows) {
    const first = before.rows.get(key)?.original ?? (move.snap ? bit(move.snap.has, indexOf(key)) : false);
    must(r.original === first, 9, `${key} would move`);
  }

  // 5, 6 and the rest of what events mean.
  const want = asked(w, e);
  const rule = e.t === 'undo' ? 6 : e.t === 'created' ? 9 : 0;
  if (want && 'ask' in want) {
    must(s.confirm === keyOf(want.ask), 5, `took ${keyOf(want.ask)} out without asking`);
    must(wants(s) === wants(before), 5, 'changed a row while asking');
  } else if (fromUser || e.t === 'created') {
    const expected = new Map([...before.rows].map(([key, r]) => [key, r.want]));
    if (e.t === 'created' && !expected.has(e.list.key)) expected.set(e.list.key, false);
    if (want) expected.set(keyOf(want.k), want.to);
    for (const [key, v] of expected) must(s.rows.get(key)?.want === v, rule, `${e.t} left ${key} at ${s.rows.get(key)?.want}, not ${v}`);
    if (want) {
      const { k, to, undo } = want;
      wish[k] = to;
      if (undo) {
        const target = changes.findLastIndex((c) => !c.undoing);
        changes = changes
          .map((c, i) => (i === target ? { ...c, undoing: true } : c))
          .filter((c, i) => i === target || c.k !== k || !c.undoing);
      } else {
        changes = [...changes.filter((c) => c.k !== k || !c.undoing), { k, set: to, undoing: false }];
      }
    }
  }
  if (e.t === 'move' && before.open) {
    const keys = visibleKeys(before);
    must(s.cursor === (keys[keys.findIndex((key) => key === before.cursor) + e.by] ?? before.cursor), 0, 'the cursor moved wrong');
  }
  if (e.t === 'back' && before.open) {
    const closed = before.confirm ? 'confirm' : before.compose && !before.compose.busy ? 'compose' : 'open';
    must(sameState(s, { ...before, [closed]: closed === 'open' ? false : null }), 0, `back should close ${closed} only`);
  }
  if (e.t === 'reload' && before.open) must(is('load').length === (before.load.tag === 'loading' ? 0 : 1), 0, 'reload did not load once');
  if (!fromUser && before.open) {
    must(before.cursor === null || s.cursor === before.cursor, 0, 'the cursor jumped by itself');
    must(before.confirm === null || !row(indexOf(before.confirm))!.want || s.confirm === before.confirm, 0, 'a question vanished');
  }
  must(!s.open || s.confirm === null || s.rows.get(s.confirm)!.want, 5, 'asks about a pointless removal');

  if (e.t === 'activate' && before.open) {
    const key = e.key ?? before.cursor;
    const newTab = e.newTab ?? false;
    const opens = key !== null && (newTab || before.mode.tag === 'find');
    must(is('open-list').length === (opens ? 1 : 0), 0, 'opened a list at the wrong time');
    if (opens) must(is('open-list')[0]!.url === `/${key}` && s.open === newTab, 0, 'opened the list the wrong way');
    if (opens && newTab) must(sameState(s, { ...before, confirm: null }), 0, 'opening a list changed something');
    if (key === null && before.mode.tag === 'save') {
      const name = before.compose?.name ?? (before.load.tag === 'ready' ? before.query : undefined);
      must(s.compose?.name === name, 0, 'no match should offer a new list, once the lists are in');
    }
  }

  if (e.t === 'create-failed') {
    if (s.open) must(s.compose?.failed === e.why, 4, 'the form does not show its failure');
    else must(is('toast').some((x) => x.list === w.create!.name && x.why === e.why), 4, 'no toast for the new list');
  }

  // 3: a load does not disturb what was written after it started.
  if (e.t === 'loaded') {
    for (const [key, was] of before.rows) {
      const k = indexOf(key);
      const now = row(k)!;
      if (bit(w.load!.settled, k)) must(now.want === was.want && now.server === was.server && !sent(k), 3, `load ${e.seq} overwrote ${key}`);
      if (w.writes.some((x) => x.k === k)) must(now.want === was.want, 3, `load ${e.seq} changed ${key} during its write`);
    }
  }

  // 4, 5: what must be on screen once a write of ours is over and Google is known to hold `held`.
  let question: number | null = null;
  const ended = (k: number, member: boolean, held: boolean, failure: Failure | null) => {
    const r = row(k)!;
    const name = listOf(k, cfg).name;
    const tookBack = member && held && !before.rows.get(keyOf(k))!.want && !bit(ours, k);
    const failed = tookBack || held !== member ? failure : null;
    if (tookBack) must(r.want && !sent(k), 5, `takes ${name} out though it may not be ours`);
    // One question at a time. Another row in the same spot says it could not be removed.
    if (tookBack && before.confirm === null) question ??= k;
    if (s.open) must(r.failed === failed, 4, `${name} says ${r.failed}, not ${failed}`);
    must(is('toast').filter((x) => x.list === name).length === (failed && !s.open ? 1 : 0), 4, `wrong number of toasts for ${name}`);
    if (failed && !s.open) must(toasted(k, tookBack ? false : member, failed), 4, `no toast for ${name}`);
    if (tookBack || (held !== member && (wish[k] === member || e.t === 'load-failed'))) wish[k] = null;
  };
  if (e.t === 'wrote') {
    const k = indexOf(e.key);
    const { member } = move.write!;
    told = withBit(told, k, member);
    ours = withBit(ours, k, member && !e.already);
    ended(k, member, member, null);
  }
  if (e.t === 'write-failed') {
    const k = indexOf(e.key);
    const { member } = move.write!;
    const reload = is('load').length > 0;
    must(reload === (UNSURE.includes(e.why) || before.load.tag !== 'ready'), 2, 'reloads exactly when only that can tell');
    if (reload) {
      lost[k] = { member, why: e.why };
      ours = withBit(ours, k, false);
      if (s.open) must(row(k)!.failed === e.why, 4, `${e.key} does not show its failure`);
    } else ended(k, member, bit(told, k), e.why);
  }
  if (e.t === 'loaded' || e.t === 'load-failed') {
    for (const key of s.rows.keys()) {
      const k = indexOf(key);
      const was = before.rows.get(key);
      if (move.snap && !bit(w.load!.settled, k)) {
        told = withBit(told, k, bit(move.snap.has, k));
        ours &= told;
        // What someone did elsewhere overrules a wish that had come true.
        const idle = !lost[k] && !w.writes.some((x) => x.k === k);
        if (idle && bit(w.outside, k) && wish[k] !== bit(told, k)) wish[k] = null;
        if (idle && was) must(row(k)!.failed === (was.want === bit(told, k) ? was.failed : null), 4, `${key} is wrong about its failure`);
      }
      const l = lost[k];
      if (!l) continue;
      lost[k] = null;
      ended(k, l.member, bit(told, k), l.why);
    }
  }
  if (!fromUser && s.open && before.confirm === null) must(s.confirm === (question === null ? null : keyOf(question)), 5, 'asks out of the blue, or not at all');

  // Effects go out into the world.
  for (const { key, member } of is('write')) {
    const k = indexOf(key);
    must(!writes.some((x) => x.k === k), 1, `two writes to ${key} at once`);
    must(row(k)!.want === member && wish[k] === member, 5, `wrote ${member} to ${key}, which nobody asked for`);
    must(bit(told, k) !== member, 9, `sent ${key} what Google already said it holds`);
    must(member || !bit(w.foreign, k) || (e.t === 'confirm' && before.confirm === key), 5, `takes ${key} out unasked, though we did not put it in`);
    writes = [...writes, { k, member, applied: false, already: false }];
  }
  for (const { seq } of is('load')) {
    must(seq > before.seq && s.seq === seq, 3, `load ${seq} reuses a number`);
    load = { snaps: [move.world.google], settled: 0 };
  }
  for (const { name } of is('create')) {
    must(create === null, 9, 'two creates at once');
    must(name !== '' && name === name.trim(), 0, `created a list called "${name}"`);
    create = { name, applied: false };
  }

  // 6: once a row is at rest its undone changes are gone, and an undo that failed stands again.
  for (const k of new Set(changes.map((c) => c.k))) {
    if (lost[k] || writes.some((x) => x.k === k)) continue;
    const at = changes.findLastIndex((c) => c.k === k);
    const c = changes[at]!;
    if (row(k)!.want !== c.set) changes = changes.toSpliced(at, 1);
    else if (c.undoing) changes = replace(changes, at, { ...c, undoing: false });
  }

  // 11
  if (e.t === 'seen') {
    const only = before.undo.map((u) => (u === e.change ? { ...u, seen: true } : u));
    must(!effects.length && sameState(s, { ...before, undo: only }), 11, 'time running out did more than silence one change');
  }
  const running = cfg.clock ? [...w.timers.filter((c) => e.t !== 'seen' || c !== e.change), ...is('linger').map((x) => x.change)] : [];
  const timers = running.filter((c) => s.undo.includes(c));
  for (const change of running) {
    if (timers.includes(change)) continue;
    const [late, more] = update(s, { t: 'seen', change });
    must(!more.length && sameState(late, s), 11, 'the time of a change that is gone still did something');
  }
  const said = machine.standing(s);
  const over = said && s.open && row(indexOf(said.key))!.writing === null;
  if (over && cfg.clock) must(said.seen || timers.includes(said), 11, `${said.key} stays announced`);
  must(is('linger').every((x) => over && x.change === said && !said.seen), 11, 'started the time of something else');

  // 10
  const visible = visibleKeys(s);
  must(s.cursor === null ? !visible.length : visible.includes(s.cursor), 10, `cursor on ${s.cursor}, visible: ${visible}`);
  if (e.t === 'query' && before.open) must(s.cursor === (visible.find((key) => !s.rows.get(key)!.want) ?? visible[0] ?? null), 10, 'cursor is not on the first list to add to');

  const { google, outside, foreign } = move.world;
  const next: World = { s, google, writes, load, create, timers, changes, wish, lost, outside, foreign, told, ours };
  atRest(next);
  return next;
}

function atRest({ s, google, writes, load, create, changes, wish, lost, outside, told }: World): void {
  const rows = [...s.rows].map(([key, r]) => ({ k: indexOf(key), key, r }));
  // 7: run.ts may let go of a closed picker once no row is writing and no list is being made.
  if (!s.open && !s.compose?.busy && rows.every(({ r }) => r.writing === null)) {
    must(!writes.length && !create && lost.every((l) => !l), 7, 'looks finished with work left');
  }
  if (writes.length || create || load) return;
  must(rows.every(({ r }) => r.writing === null) && !s.compose?.busy && s.load.tag !== 'loading', 7, 'waits for an answer that will not come');
  must((s.undo.length > 0) === changes.length > 0, 6, `offers ${s.undo.length} undos for ${changes.length} changes`);
  for (const { k, key, r } of rows) must(r.want === bit(told, k) && r.server === r.want, 2, `${key} shows ${r.want}, Google said ${bit(told, k)}`);
  if (s.load.tag !== 'ready') return;
  for (const { k, key, r } of rows) {
    must(bit(outside, k) || r.want === bit(google.has, k), 2, `${key} shows ${r.want}, Google holds ${bit(google.has, k)}`);
    must(wish[k] === null || wish[k] === r.want, 7, `the user asked for ${key}=${wish[k]} and nobody said it failed`);
  }
  if (s.open) must(rows.length === Math.log2(google.made + 1), 2, 'a list on Google is not on screen');
}

// ── The search ──────────────────────────────────────────────────────────────────────────

const bool = (b: boolean | null) => (b === null ? '.' : b ? '1' : '0');
const why = (f: Failure | null | undefined) => (f ? f.slice(0, 2) : '.');

/** Everything that can matter later. Of the load numbers, that is only what was written since the newest one. */
function canon({ s, google, writes, load, create, timers, changes, wish, lost, outside, foreign, told, ours }: World): string {
  let out = `${bool(s.open)}${s.load.tag[0]}|${s.query}|${s.cursor}|${s.confirm}|`;
  for (const { key } of s.lists) {
    const r = s.rows.get(key)!;
    // On a row at rest the reason is only there to be read.
    const failed = r.writing === null ? bool(!!r.failed) : why(r.failed);
    out += key + bool(r.server) + bool(r.want) + bool(r.writing) + failed + bool(r.original) + bool(r.ours) + bool(!!load && r.touched >= s.seq);
  }
  out += '|';
  for (const u of s.undo) out += u.key + bool(u.to) + bool(u.seen) + bool(timers.includes(u));
  if (s.compose) out += `|${s.compose.name},${bool(s.compose.busy)}${why(s.compose.failed)}`;
  out += `|${google.made},${google.has}|`;
  for (const x of [...writes].sort((a, b) => a.k - b.k)) out += x.k + bool(x.member) + bool(x.applied) + bool(x.already);
  if (load) out += `|${load.settled}:${load.snaps.map((x) => x.made * 64 + x.has).sort().join()}`;
  if (create) out += `|${create.name}${bool(create.applied)}`;
  out += '|';
  for (const c of changes) out += c.k + bool(c.set) + bool(c.undoing);
  return `${out}|${wish.map(bool).join('')}|${lost.map((l) => (l ? bool(l.member) + why(l.why) : '.')).join('')}|${outside},${foreign},${told},${ours}`;
}

/** Same as far as the machine goes: nothing pending is compared. */
const sameState = (a: State, b: State) => {
  const world = { google: { made: 0, has: 0 }, writes: [], load: null, create: null, timers: [], changes: [], wish: [], lost: [], outside: 0, foreign: 0, told: 0, ours: 0 };
  return canon({ s: a, ...world }) === canon({ s: b, ...world });
};

/** A search that passes this is not finite, or not worth its time. */
const MAX_STATES = 1_000_000;

interface Result {
  readonly states: number;
  readonly steps: number;
  /** Steps not followed because they go past a bound. */
  readonly cut: number;
  readonly violation: { readonly invariant: number; readonly message: string; readonly trace: readonly string[] } | null;
}

function explore(cfg: Config, { init, update }: Machine = machine): Result {
  const total = cfg.lists.length + (cfg.creates ?? 0);
  const google: Snap = {
    made: (1 << cfg.lists.length) - 1,
    has: cfg.mode === 'find' ? 0 : [...cfg.lists].reduce((mask, c, k) => withBit(mask, k, c !== c.toLowerCase()), 0),
  };
  const mode: Mode = cfg.mode === 'find' ? { tag: 'find' } : { tag: 'save', place };
  const [s] = init(mode);
  const start: World = {
    s, google, writes: [], load: { snaps: [google], settled: 0 }, create: null, timers: [],
    changes: [], wish: Array(total).fill(null), lost: Array(total).fill(null),
    outside: 0, foreign: google.has, told: 0, ours: 0,
  };

  const seen = new Set([canon(start)]);
  const parent = [-1];
  const label = [''];
  const trace = (id: number, last: string) => {
    const lines = [last];
    for (let at = id; at > 0; at = parent[at]!) lines.unshift(label[at]!);
    return lines;
  };
  let frontier: { readonly w: World; readonly id: number }[] = [{ w: start, id: 0 }];
  let steps = 0;
  let cut = 0;
  while (frontier.length) {
    const next: typeof frontier = [];
    for (const { w, id } of frontier) {
      for (const move of moves(w, cfg)) {
        steps++;
        let after: World;
        try {
          after = step(w, move, cfg, update);
        } catch (error) {
          if (!(error instanceof Violation)) throw new Error(`crashed after:\n${trace(id, move.label).join('\n')}`, { cause: error });
          return { states: seen.size, steps, cut, violation: { invariant: error.invariant, message: error.message, trace: trace(id, move.label) } };
        }
        if (Math.max(after.s.undo.length, after.changes.length) > cfg.undo) {
          cut++;
          continue;
        }
        const key = canon(after);
        if (seen.has(key)) continue;
        seen.add(key);
        parent.push(id);
        label.push(move.label);
        next.push({ w: after, id: parent.length - 1 });
        if (seen.size > MAX_STATES) throw new Error(`more than ${MAX_STATES} states, last after:\n${trace(id, move.label).join('\n')}\n${key}`);
      }
    }
    frontier = next;
  }
  return { states: seen.size, steps, cut, violation: null };
}

const show = ({ violation }: Result) =>
  violation && `${violation.message}\n${violation.trace.map((line, i) => `  ${i + 1}. ${line}`).join('\n')}`;

// ── The runs ────────────────────────────────────────────────────────────────────────────

const ALL_FAILURES: readonly Failure[] = ['offline', 'changed', 'refused', 'rate-limited', 'signed-out'];
const WRITES = ['confirm', 'undo', 'reload', 'close'] as const;
const COMPOSE = ['compose', 'compose-submit'] as const;
const queries = ['', 'b', 'z'];

const RUNS = {
  'one list, every failure': { lists: 'A', failures: ALL_FAILURES, user: [...WRITES, 'back'], outside: 1, clock: true, undo: 4 },
  'two lists, writing': { lists: 'Ab', user: ['confirm', 'undo', 'reload', 'close'], outside: 1, undo: 1 },
  'two lists, both changed elsewhere': { lists: 'Ab', user: ['confirm', 'undo', 'close'], outside: 2, undo: 1 },
  'two lists, undoing': { lists: 'Ab', failures: ['offline'], user: ['confirm', 'undo'], outside: 1, undo: 2 },
  'two lists, going quiet': { lists: 'ab', failures: ['refused'], user: ['confirm', 'undo', 'close'], clock: true, undo: 2 },
  'three lists': { lists: 'Abc', failures: ['refused'], user: ['confirm', 'undo', 'close'], outside: 1, undo: 1 },
  'searching': { lists: 'aB', failures: ['refused'], user: ['activate', 'move', 'confirm', 'undo', 'back', 'close'], queries, outside: 1, undo: 1 },
  'creating': { lists: 'b', creates: 1, failures: ['refused'], user: ['activate', 'confirm', 'undo', 'back', 'reload', 'close', ...COMPOSE], queries: ['z'], outside: 1, undo: 1 },
  'creating, answers lost': { lists: '', creates: 1, user: [...COMPOSE, 'compose-name', 'confirm', 'undo', 'reload', 'close'], outside: 1, undo: 2 },
  'creating twice': { lists: '', creates: 2, user: [...COMPOSE, 'compose-name', 'undo', 'close'], undo: 1 },
  'finding': { lists: 'abc', creates: 1, mode: 'find', user: [...WRITES, ...COMPOSE, 'compose-name', 'activate', 'back', 'move'], queries, undo: 1 },
} satisfies Record<string, Config>;

test.each(Object.entries(RUNS))('holds in every reachable state: %s', (name, cfg) => {
  const start = Date.now();
  const result = explore(cfg);
  process.stdout.write(`${name}: ${result.states} states, ${result.steps} steps, ${result.cut} past the bound, ${Date.now() - start} ms\n`);
  expect(show(result)).toBeNull();
}, 60_000);

// ── Can the checker see a bug at all? One small bug or two per invariant. ───────────────

type Update = Machine['update'];
const real: Update = (s, e) => machine.update(s, e);
const patch = (s: State, key: ListKey, change: Partial<Row>): State =>
  ({ ...s, rows: new Map(s.rows).set(key, { ...s.rows.get(key)!, ...change }) });

const MUTANTS: readonly (readonly [invariant: number, bug: string, cfg: Config, update: Update])[] = [
  [1, 'a click during a write sends another', RUNS['two lists, writing'], (s, e) => {
    const [next, effects] = real(s, e);
    const busy = e.t === 'activate' && e.key && s.rows.get(e.key)!.writing !== null && !next.confirm;
    return busy ? [next, [...effects, { t: 'write', key: e.key!, member: next.rows.get(e.key!)!.want }]] : [next, effects];
  }],
  [2, 'a lost answer counts as a no', { ...RUNS['two lists, writing'], user: ['confirm'] }, (s, e) => {
    if (e.t !== 'write-failed' || e.why !== 'offline') return real(s, e);
    const [next, effects] = real(s, { ...e, why: 'refused' });
    return [patch(next, e.key, { failed: 'offline' }), effects];
  }],
  [2, 'a change made elsewhere is never shown', RUNS['two lists, writing'], (s, e) => {
    const [next, effects] = real(s, e);
    if (e.t !== 'loaded') return [next, effects];
    return [[...s.rows].reduce((n, [key, r]) => (r.writing === null ? patch(n, key, { server: r.server, want: r.want }) : n), next), effects];
  }],
  [3, 'a load overwrites newer writes', RUNS['two lists, writing'], (s, e) => {
    if (e.t !== 'loaded') return real(s, e);
    return real({ ...s, rows: new Map([...s.rows].map(([key, r]) => [key, { ...r, touched: 0 }])) }, e);
  }],
  [3, 'an outdated load is believed', RUNS['one list, every failure'], (s, e) => real(s, e.t === 'loaded' ? { ...e, seq: s.seq } : e)],
  [4, 'no toasts', RUNS['two lists, writing'], (s, e) => {
    const [next, effects] = real(s, e);
    return [next, effects.filter((x) => x.t !== 'toast')];
  }],
  [4, 'a reload wipes failures off the rows', RUNS['two lists, writing'], (s, e) => {
    const [next, effects] = real(s, e);
    if (e.t !== 'loaded') return [next, effects];
    return [[...next.rows].reduce((n, [key, r]) => (r.writing === null ? patch(n, key, { failed: null }) : n), next), effects];
  }],
  [5, 'a click removes without asking', RUNS['two lists, writing'], (s, e) => {
    const [next, effects] = real(s, e);
    return e.t === 'activate' && next.confirm ? real(next, { t: 'confirm' }) : [next, effects];
  }],
  [5, 'undo removes without asking', RUNS['one list, every failure'], (s, e) => {
    const [next, effects] = real(s, e);
    return e.t === 'undo' && next.confirm ? real(next, { t: 'confirm' }) : [next, effects];
  }],
  [5, 'a save counts as ours though Google already held it', RUNS['two lists, writing'], (s, e) =>
    real(s, e.t === 'wrote' ? { ...e, already: false } : e)],
  [5, 'taking back a save removes what was there already', RUNS['two lists, writing'], (s, e) =>
    real(s, e.t === 'wrote' && !s.rows.get(e.key)!.want ? { ...e, already: false } : e)],
  [5, 'after a lost answer, a place that is there counts as ours', RUNS['one list, every failure'], (s, e) => {
    const [next, effects] = real(s, e);
    if (e.t !== 'loaded') return [next, effects];
    return [[...s.rows].reduce((n, [key, r]) => (r.failed && !r.server && n.rows.get(key)!.server ? patch(n, key, { ours: true }) : n), next), effects];
  }],
  [5, 'a removal that failed in doubt leaves the place ours', RUNS['one list, every failure'], (s, e) => {
    const [next, effects] = real(s, e);
    return [e.t === 'write-failed' ? patch(next, e.key, { ours: s.rows.get(e.key)!.ours }) : next, effects];
  }],
  [6, 'undo takes the oldest change', RUNS['two lists, undoing'], (s, e) =>
    real(e.t === 'undo' ? { ...s, undo: s.undo.toReversed() } : s, e)],
  [6, 'an undo that fails cannot be repeated', RUNS['two lists, undoing'], (s, e) => {
    const [next, effects] = real(s, e);
    const undone = e.t === 'undo' && !next.confirm;
    return [undone ? { ...next, undo: next.undo.filter((u) => next.rows.get(u.key)!.want !== u.to) } : next, effects];
  }],
  [6, 'a failed change can be undone', RUNS['two lists, writing'], (s, e) => {
    const [next, effects] = real(s, e);
    return [e.t === 'write-failed' ? { ...next, undo: s.undo } : next, effects];
  }],
  [7, 'closing forgets what is still to be sent', RUNS['two lists, writing'], (s, e) => {
    if (s.open || e.t !== 'wrote') return real(s, e);
    return real(patch(s, e.key, { want: s.rows.get(e.key)!.writing! }), e);
  }],
  [7, 'a late load opens the picker again', RUNS['two lists, writing'], (s, e) => {
    const [next, effects] = real(s, e);
    return [e.t === 'loaded' ? { ...next, open: true } : next, effects];
  }],
  [8, 'a click in find mode saves', RUNS['finding'], (s, e) => {
    if (e.t !== 'activate') return real(s, e);
    const [next, effects] = real({ ...s, mode: { tag: 'save', place } }, e);
    return [{ ...next, mode: s.mode }, effects];
  }],
  [9, 'a new list the reload already showed is added again', RUNS['creating twice'], (s, e) => {
    const [next, effects] = real(s, e);
    return [e.t === 'created' && s.rows.has(e.list.key) ? { ...next, lists: [e.list, ...next.lists] } : next, effects];
  }],
  [9, 'a new list gets the place a second time', RUNS['creating'], (s, e) => {
    const [next, effects] = real(s, e);
    if (e.t !== 'wrote' || !s.lists.find((l) => l.key === e.key)!.name.startsWith('z') || !next.rows.get(e.key)!.want) return [next, effects];
    return [patch(next, e.key, { writing: true }), [...effects, { t: 'write', key: e.key, member: true }]];
  }],
  [10, 'the cursor stays put when the query changes', RUNS['searching'], (s, e) => {
    const [next, effects] = real(s, e);
    return [e.t === 'query' ? { ...next, cursor: s.cursor } : next, effects];
  }],
  [11, 'only an answer about a change starts its time', RUNS['one list, every failure'], (s, e) => {
    const [next, effects] = real(s, e);
    return [next, effects.filter((x) => x.t !== 'linger' || e.t === 'wrote')];
  }],
  [11, 'the time of one change silences another', RUNS['two lists, going quiet'], (s, e) =>
    real(s, e.t === 'seen' ? { ...e, change: machine.standing(s) ?? e.change } : e)],
  [11, 'what went quiet cannot be undone', RUNS['one list, every failure'], (s, e) => {
    const [next, effects] = real(s, e);
    return [e.t === 'seen' ? { ...next, undo: next.undo.filter((u) => !u.seen) } : next, effects];
  }],
];

test.each(MUTANTS)('catches a break of invariant %i: %s', (invariant, _bug, cfg, update) => {
  const { violation } = explore(cfg, { init: machine.init, update });
  expect(violation?.invariant, show({ violation } as Result) ?? 'survived').toBe(invariant);
}, 60_000);

test('every invariant has a mutant', () => {
  expect([...new Set(MUTANTS.map(([invariant]) => invariant))]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
});

test('a new name is cut to 40 characters, never through a surrogate pair', () => {
  const [s] = machine.init({ tag: 'save', place });
  const after = (...events: Event[]) => events.reduce((now, e) => machine.update(now, e)[0], s).compose!.name;
  const text = fc.string({ unit: fc.constantFrom('a', ' ', '🍜'), minLength: 20, maxLength: 45 });
  fc.assert(fc.property(text, (typed) => {
    for (const [full, name] of [
      [typed, after({ t: 'compose' }, { t: 'compose-name', text: typed })],
      [typed.trim(), after({ t: 'query', text: typed }, { t: 'compose' })],
    ] as const) {
      expect(full.startsWith(name) && name.isWellFormed()).toBe(true);
      expect(name.length).toBeLessThanOrEqual(40);
      if (name !== full) expect(name.length).toBeGreaterThanOrEqual(39);
    }
  }));
});
