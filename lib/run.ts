import { init, update, type Effect, type Event, type Mode, type Step } from './machine';
import { MapsError, type Failure, type MapsApi } from './types';
import type { Picker } from './ui/picker';
import { failureText } from './ui/words';

export interface Deps {
  readonly api: MapsApi;
  readonly picker: (send: (event: Event) => void) => Picker;
  readonly toast: (text: string) => void;
  readonly openList: (url: string, newTab: boolean) => void;
}

export interface Session {
  send(event: Event): void;
  readonly open: boolean;
}

let unfinished = 0;
/** Whether leaving the page now could lose a change. */
export const isChanging = () => unfinished > 0;
function changing<T>(request: Promise<T>): Promise<T> {
  unfinished++;
  return request.finally(() => unfinished--);
}

/** Opens a picker and drives it until it is closed and its last write has settled. */
export function start(mode: Mode, deps: Deps): Session {
  const place = mode.tag === 'save' ? mode.place : null;
  const queue: Event[] = [];
  const first = init(mode);
  let state = first[0];
  let busy = true;
  let destroyed = false;
  const picker = deps.picker(send);
  run(first);
  return {
    send,
    get open() { return state.open; },
  };

  function send(event: Event): void {
    queue.push(event);
    if (!busy) run(next());
  }

  function next(): Step | undefined {
    const event = queue.shift();
    return event && update(state, event);
  }

  function run(step: Step | undefined): void {
    busy = true;
    try {
      for (; step; step = next()) {
        state = step[0];
        if (state.open) picker.render(state);
        else if (!destroyed) {
          destroyed = true;
          picker.destroy();
        }
        step[1].forEach(perform);
      }
    } finally {
      busy = false;
    }
  }

  function perform(effect: Effect): void {
    switch (effect.t) {
      case 'load':
        return ask(
          () => deps.api.load(place),
          (snapshot) => ({ t: 'loaded', seq: effect.seq, snapshot }),
          (why) => ({ t: 'load-failed', seq: effect.seq, why }),
        );
      case 'write':
        return ask(
          // The machine never writes in find mode (its invariant 8).
          () => changing(deps.api.write(place!, effect.key, effect.member)),
          (already) => ({ t: 'wrote', key: effect.key, already }),
          (why) => ({ t: 'write-failed', key: effect.key, why }),
        );
      case 'create':
        return ask(
          () => changing(deps.api.create(effect.name)),
          (list) => ({ t: 'created', list }),
          (why) => ({ t: 'create-failed', why }),
        );
      case 'open-list':
        return deps.openList(effect.url, effect.newTab);
      case 'linger':
        return void setTimeout(() => send({ t: 'seen', change: effect.change }), 5000);
      case 'toast':
        return deps.toast(failureText(effect.list, effect.member, effect.why));
    }
  }

  function ask<T>(request: () => Promise<T>, done: (value: T) => Event, failed: (why: Failure) => Event): void {
    // Not a catch() at the end: a bug thrown while handling the answer would send a second one.
    void (async () => request())().then(
      (value) => send(done(value)),
      (error: unknown) => {
        const known = error instanceof MapsError;
        if (!known) queueMicrotask(() => { throw error; });
        send(failed(known ? error.failure : 'changed'));
      },
    );
  }
}
