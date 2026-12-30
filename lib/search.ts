import type { List, ListKey } from './types';

/** A list that survived the query. `marks` are [start, end) offsets into `list.name`. */
export interface Match {
  readonly list: List;
  readonly marks: readonly (readonly [number, number])[];
}

/** `at[i]` is where the character behind `text[i]` starts in the name. One extra entry holds the name's length. */
type Folded = { readonly text: string; readonly at: readonly number[] };

// Upper case comes last because it does not depend on neighbors: "Σ" lowers to "σ" or "ς". It also makes "ß" equal "SS".
const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().toUpperCase();

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const cache = new WeakMap<List, Folded>();

function folded(list: List): Folded {
  let hit = cache.get(list);
  if (!hit) {
    let text = '';
    let start = 0;
    const at: number[] = [];
    for (const { segment, index } of graphemes.segment(list.name)) {
      // Some combining marks, such as Burmese vowels, are graphemes of their own.
      if (!/^\p{M}/u.test(segment)) start = index;
      const piece = fold(segment);
      for (let i = 0; i < piece.length; i++) at.push(start);
      text += piece;
    }
    cache.set(list, (hit = { text, at: [...at, list.name.length] }));
  }
  return hit;
}

function find(list: List, words: readonly string[]): { tier: number; marks: Match['marks'] } | null {
  const { text, at } = folded(list);
  const spans: [number, number][] = [];
  let tier = 2;
  for (const word of words) {
    let i = text.indexOf(word);
    if (i < 0) return null;
    for (; i >= 0; i = text.indexOf(word, i + 1)) {
      tier = Math.min(tier, i === 0 ? 0 : /[\p{L}\p{N}]$/u.test(text.slice(0, i)) ? 2 : 1);
      let end = i + word.length;
      while (at[end] === at[end - 1]) end++;
      spans.push([at[i]!, at[end]!]);
    }
  }
  const marks: [number, number][] = [];
  for (const [start, end] of spans.sort((a, b) => a[0] - b[0])) {
    const last = marks.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else marks.push([start, end]);
  }
  return { tier, marks };
}

export function search(lists: readonly List[], first: (key: ListKey) => boolean, query: string): readonly Match[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return lists
    .flatMap((list) => {
      const found = find(list, words);
      return found ? [{ rank: found.tier + (first(list.key) ? 0 : 3), match: { list, marks: found.marks } }] : [];
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ match }) => match);
}
