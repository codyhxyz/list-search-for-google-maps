import fc from 'fast-check';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Effect, Event, Mode, State } from '../lib/machine';
import { start, type Deps } from '../lib/run';
import { MapsError, type List, type ListKey, type Place, type Snapshot } from '../lib/types';

// A scripted machine: step n of the script answers the nth call, whatever the event was.
interface Scripted {
  readonly open: boolean;
  readonly effects: readonly Effect[];
}
const machine = vi.hoisted(() => ({
  script: [] as Scripted[],
  seen: [] as Event[],
  violations: [] as string[],
  /** Set while the runner is inside an update, a render or an effect. */
  inside: null as string | null,
}));
vi.mock('../lib/machine', () => {
  const step = () => {
    if (machine.inside) machine.violations.push(`update ran inside ${machine.inside}`);
    const { open, effects } = machine.script.shift() ?? { open: last, effects: [] };
    last = open;
    return [{ open }, effects];
  };
  let last = true;
  return {
    init: step,
    update: (_state: State, event: Event) => {
      machine.seen.push(event);
      return step();
    },
  };
});

const place: Place = { fid: '0x1:0x2', lat: '1.0', lng: '2.0', name: 'Cafe Invented' };
const save: Mode = { tag: 'save', place };
const key = (name: string) => name as ListKey;
const list = (name: string): List => ({ key: key(name), name, count: null, kind: 'own', emoji: null, shared: false, url: '' });
const snapshot: Snapshot = { lists: [], memberOf: new Set() };
const flush = () => new Promise((resolve) => setImmediate(resolve));

type Outcome = 'ok' | 'refused' | 'bug';
interface Request {
  readonly call: string;
  readonly settle: (outcome: Outcome) => Event;
}

/** Fake Deps. Every collaborator calls `poke`, which tries to make the runner nest. */
function rig(poke: (send: (event: Event) => void) => void = () => {}, syncBugs = false) {
  const pending: Request[] = [];
  const log = { renders: 0, destroys: 0, toasts: [] as string[], opened: [] as string[], late: 0, syncBugs: 0 };
  let send: (event: Event) => void = () => {};
  const inside = (name: string) => {
    machine.inside = name;
    poke(send);
    machine.inside = null;
  };
  const request = <T>(call: string, value: T, good: Event, bad: (why: 'refused' | 'changed') => Event) => {
    inside(call);
    if (syncBugs) {
      log.syncBugs++;
      throw new TypeError(call);
    }
    return new Promise<T>((resolve, reject) => {
      pending.push({
        call,
        settle(outcome) {
          if (outcome === 'ok') resolve(value);
          else reject(outcome === 'refused' ? new MapsError('refused', call) : new TypeError(call));
          return outcome === 'ok' ? good : bad(outcome === 'refused' ? 'refused' : 'changed');
        },
      });
    });
  };
  let loads = 0;
  const deps: Deps = {
    api: {
      load: (at) => {
        const seq = loads++;
        return request(`load ${at?.fid ?? 'null'}`, snapshot, { t: 'loaded', seq, snapshot }, (why) => ({ t: 'load-failed', seq, why }));
      },
      write: (at, k, member) =>
        request(`write ${at.fid} ${k} ${member}`, member, { t: 'wrote', key: k, already: member }, (why) => ({ t: 'write-failed', key: k, why })),
      create: (name) => {
        const made = list(name);
        return request(`create ${name}`, made, { t: 'created', list: made }, (why) => ({ t: 'create-failed', why }));
      },
    },
    picker: (s) => {
      send = s;
      inside('picker');
      return {
        render() {
          log.renders++;
          if (log.destroys) log.late++;
          inside('render');
        },
        destroy() {
          log.destroys++;
          inside('destroy');
        },
      };
    },
    toast: (text) => {
      log.toasts.push(text);
      inside('toast');
    },
    openList: (url, newTab) => {
      log.opened.push(`${url} ${newTab}`);
      inside('openList');
    },
  };
  return { deps, log, pending };
}

let surfaced: unknown[] = [];
const microtask = globalThis.queueMicrotask;
beforeEach(() => {
  surfaced = [];
  vi.stubGlobal('queueMicrotask', (job: () => void) =>
    microtask(() => {
      try {
        job();
      } catch (error) {
        surfaced.push(error);
      }
    }),
  );
  machine.script = [];
  machine.seen = [];
  machine.violations = [];
  machine.inside = null;
});
afterEach(() => vi.unstubAllGlobals());

const kinds = fc.constantFrom('load', 'write', 'create', 'open-list', 'toast');
const scripts = fc
  .record({
    steps: fc.array(fc.array(kinds, { maxLength: 3 }), { minLength: 1, maxLength: 12 }),
    closeAt: fc.integer({ min: 1, max: 14 }),
  })
  .map(({ steps, closeAt }) => {
    let seq = 0;
    let id = 0;
    const effect = (kind: string): Effect => {
      const name = `list ${id++}`;
      switch (kind) {
        case 'load':
          return { t: 'load', seq: seq++ };
        case 'write':
          return { t: 'write', key: key(name), member: id % 2 === 0 };
        case 'create':
          return { t: 'create', name };
        case 'open-list':
          return { t: 'open-list', url: name, newTab: id % 2 === 0 };
        default:
          return { t: 'toast', list: name, member: true, why: 'offline' };
      }
    };
    return steps.map((step, i): Scripted => ({ open: i < closeAt, effects: step.map(effect) }));
  });
const moves = fc.array(
  fc.record({
    pick: fc.nat(),
    outcome: fc.constantFrom<Outcome>('ok', 'refused', 'bug'),
    user: fc.boolean(),
    wait: fc.boolean(),
  }),
  { maxLength: 40 },
);

test('any completion order: one answer per request, one destroy, no nesting', async () => {
  await fc.assert(
    fc.asyncProperty(scripts, moves, fc.nat({ max: 6 }), async (script, plan, pokes) => {
      machine.script = [...script];
      machine.seen = [];
      machine.violations = [];
      surfaced = [];
      let left = pokes;
      const sent: Event[] = [];
      const { deps, log, pending } = rig((send) => {
        if (left-- <= 0) return;
        const event: Event = { t: 'query', text: `poke ${left}` };
        sent.push(event);
        send(event);
      });
      const session = start(save, deps);

      const expected: Event[] = [];
      let bugs = 0;
      const settle = (pick: number, outcome: Outcome) => {
        const [request] = pending.splice(pick % pending.length, 1);
        expected.push(request!.settle(outcome));
        if (outcome === 'bug') bugs++;
      };
      for (const { pick, outcome, user, wait } of plan) {
        if (user) {
          const event: Event = { t: 'move', by: pick };
          sent.push(event);
          session.send(event);
        }
        if (pending.length) settle(pick, outcome);
        if (wait) await flush();
      }
      await flush();
      while (pending.length) {
        settle(0, 'ok');
        await flush();
      }

      const consumed = script.slice(0, script.length - machine.script.length);
      const effects = consumed.flatMap((step) => step.effects);
      const of = (t: Effect['t']) => effects.filter((e) => e.t === t).length;
      const closed = consumed.some((step) => !step.open);
      const isAnswer = (e: Event) => e.t !== 'query' && e.t !== 'move';

      expect(machine.violations).toEqual([]);
      expect(expected).toHaveLength(of('load') + of('write') + of('create'));
      expect(machine.seen.filter(isAnswer)).toHaveLength(expected.length);
      expect(machine.seen.filter(isAnswer)).toEqual(expect.arrayContaining(expected));
      expect(machine.seen.filter((e) => !isAnswer(e))).toEqual(sent);
      expect(log.destroys).toBe(closed ? 1 : 0);
      expect(log.late).toBe(0);
      expect(session.open).toBe(!closed);
      expect(log.toasts).toHaveLength(of('toast'));
      expect(log.opened).toHaveLength(of('open-list'));
      expect(surfaced).toHaveLength(bugs);
    }),
    { numRuns: 500 },
  );
});

test('each effect reaches Google with the place on screen', () => {
  machine.script = [
    {
      open: true,
      effects: [
        { t: 'load', seq: 0 },
        { t: 'write', key: key('Hotels'), member: false },
        { t: 'create', name: 'Bars' },
        { t: 'open-list', url: 'https://example.com/l', newTab: true },
      ],
    },
  ];
  const { deps, log, pending } = rig();
  start(save, deps);
  expect(pending.map((r) => r.call)).toEqual(['load 0x1:0x2', 'write 0x1:0x2 Hotels false', 'create Bars']);
  expect(log.opened).toEqual(['https://example.com/l true']);
});

test('a change is announced for five seconds', () => {
  vi.useFakeTimers();
  try {
    const change = { key: key('Hotels'), to: false, seen: false };
    machine.script = [{ open: true, effects: [{ t: 'linger', change }] }];
    start(save, rig().deps);
    vi.advanceTimersByTime(4999);
    expect(machine.seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(machine.seen).toEqual([{ t: 'seen', change }]);
  } finally {
    vi.useRealTimers();
  }
});

test('find mode loads without a place', () => {
  machine.script = [{ open: true, effects: [{ t: 'load', seq: 0 }] }];
  const { deps, pending } = rig();
  start({ tag: 'find' }, deps);
  expect(pending.map((r) => r.call)).toEqual(['load null']);
});

test('a request that throws before returning a promise is answered and surfaced', async () => {
  machine.script = [{ open: true, effects: [{ t: 'create', name: 'Bars' }] }];
  const { deps, log } = rig(undefined, true);
  start(save, deps);
  await flush();
  expect(log.syncBugs).toBe(1);
  expect(machine.seen).toEqual([{ t: 'create-failed', why: 'changed' }]);
  expect(surfaced).toEqual([new TypeError('create Bars')]);
});

test('a render that throws while an answer is handled does not turn into a second answer', async () => {
  machine.script = [
    { open: true, effects: [{ t: 'load', seq: 0 }] },
    { open: true, effects: [] },
  ];
  const { deps, pending } = rig();
  let renders = 0;
  const crash = new Error('picker bug');
  const picker: Deps['picker'] = () => ({
    render: () => {
      if (++renders === 2) throw crash;
    },
    destroy: () => {},
  });
  const unhandled: unknown[] = [];
  const before = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', (error) => unhandled.push(error));
  try {
    const session = start(save, { ...deps, picker });
    pending[0]!.settle('ok');
    await flush();
    await flush();
    expect(machine.seen.map((e) => e.t)).toEqual(['loaded']);
    expect(unhandled).toEqual([crash]);
    session.send({ t: 'undo' });
    expect(renders).toBe(3);
  } finally {
    process.removeAllListeners('unhandledRejection');
    before.forEach((listener) => process.on('unhandledRejection', listener));
  }
});

test('a write that fails after closing still shows its toast, in plain words', async () => {
  machine.script = [
    { open: true, effects: [{ t: 'write', key: key('Hotels'), member: true }] },
    { open: false, effects: [] },
    { open: false, effects: [{ t: 'toast', list: 'Hotels', member: true, why: 'offline' }] },
  ];
  const { deps, log, pending } = rig();
  const session = start(save, deps);
  session.send({ t: 'close' });
  expect(session.open).toBe(false);
  pending[0]!.settle('refused');
  await flush();
  expect(log.toasts).toEqual(["Couldn't save to \u2068Hotels\u2069: Google can't be reached right now."]);
  expect(log.destroys).toBe(1);
});

test.each(['ok', 'refused'] as const)('leaving the page is unsafe until every change is answered (%s)', async (outcome) => {
  machine.script = [{ open: true, effects: [{ t: 'load', seq: 0 }, { t: 'write', key: key('Hotels'), member: true }, { t: 'create', name: 'Bars' }] }];
  const { deps, pending } = rig();
  // Other tests leave requests open on purpose.
  vi.resetModules();
  const { isChanging, start } = await import('../lib/run');
  expect(isChanging()).toBe(false);
  start(save, deps);
  for (const unsafe of [true, false]) {
    expect(isChanging()).toBe(true);
    pending[unsafe ? 1 : 2]!.settle(outcome);
    await flush();
    expect(isChanging()).toBe(unsafe);
  }
});
