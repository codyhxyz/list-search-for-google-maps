import type { Failure } from '../types';

export const WHY: Readonly<Record<Failure, string>> = {
  'signed-out': "you're signed out of Google",
  offline: "Google can't be reached right now",
  'rate-limited': 'Google is getting too many requests',
  refused: "Google didn't allow it",
  changed: "Google's answer didn't make sense to this extension",
};

/** Keeps a name in another writing direction from reordering the sentence around it. */
export const isolate = (name: string) => `\u2068${name}\u2069`;

export const failureText = (list: string, member: boolean, why: Failure) =>
  `Couldn't ${member ? 'save to' : 'remove from'} ${isolate(list)}: ${WHY[why]}.`;
