import fc from 'fast-check';
import { expect, it } from 'vitest';
import { search } from '../lib/search';
import type { List, ListKey } from '../lib/types';

const list = (name: string, i = 0): List => ({
  key: `k${i}` as ListKey, name, count: null, kind: 'own', emoji: null, shared: false, url: '',
});
const names = (query: string, ...all: string[]) => search(all.map(list), () => false, query).map((m) => m.list.name);

// The module folds a name piece by piece; these fold it whole, so agreement proves the pieces and offsets add up.
const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().toUpperCase();
const wordsOf = (query: string) => fold(query).split(/\s+/).filter(Boolean);
const indexesOf = (text: string, word: string) => [...Array(text.length).keys()].filter((i) => text.startsWith(word, i));

// Each piece changes length when folded, joins its neighbor, or takes two UTF-16 units.
const piece = fc.constantFrom(
  'a', 'A', 'b', 'é', 'e\u0301', '\u0301', 'ﬁ', 'f', 'i', 'İ', 'ı', 'ß', 'ẞ', 's', 'Σ', 'σ', 'ς', 'ａ', 'ガ', 'ｶﾞ', 'ﾞ',
  '한', '\u1112\u1161\u11ab', '\u1112\u1161', 'က', 'ာ', '\u200c', '\u200d', '👨‍👩‍👧', '👩', '👍🏽', '👍', '🇫🇷', '𠮷', '´', '-', '1', ' ', '\u3000',
);
const text = (max: number) => fc.array(piece, { maxLength: max }).map((p) => p.join(''));
const lists = fc.array(text(8), { maxLength: 12 }).map((all) => all.map(list));
const query = fc.array(text(2), { maxLength: 3 }).map((w) => w.join(' '));
const firsts = fc.uniqueArray(fc.nat(11)).map((all) => {
  const keys = new Set<string>(all.map((i) => `k${i}`));
  return (key: ListKey) => keys.has(key);
});

it('returns exactly the lists whose name contains every word', () => {
  fc.assert(fc.property(lists, firsts, query, (all, first, q) => {
    const kept = new Set(search(all, first, q).map((m) => m.list));
    for (const l of all) expect(kept.has(l)).toBe(wordsOf(q).every((w) => fold(l.name).includes(w)));
  }));
});

it('ignores the order and case of the words', () => {
  const shuffled = query.chain((q) => {
    const words = q.split(' ');
    return fc.tuple(fc.constant(q), fc.shuffledSubarray(words, { minLength: words.length }));
  });
  fc.assert(fc.property(lists, firsts, shuffled, (all, first, [q, words]) => {
    expect(search(all, first, words.join(' ').toLowerCase())).toEqual(search(all, first, q));
  }));
});

it('orders by group, then by where a word starts, then as Google did', () => {
  const tier = (name: string, words: string[]) => {
    const at = words.flatMap((w) => indexesOf(fold(name), w));
    if (at.includes(0)) return 0;
    return at.some((i) => !/[\p{L}\p{N}]$/u.test(fold(name).slice(0, i))) ? 1 : 2;
  };
  const few = (max: number) => fc.array(fc.constantFrom('a', 'É', '-', ' '), { minLength: 1, maxLength: max }).map((p) => p.join(''));
  const similar = fc.array(few(4), { maxLength: 12 }).map((all) => all.map(list));
  fc.assert(fc.property(similar, firsts, few(3), (all, first, q) => {
    const place = (l: List) => [first(l.key) ? 0 : 1, tier(l.name, wordsOf(q)), all.indexOf(l)] as const;
    const got = search(all, first, q).map((m) => place(m.list));
    expect(got).toEqual([...got].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]));
  }));
});

it('marks exactly the whole characters the words touch', () => {
  const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
  fc.assert(fc.property(lists, query, (all, q) => {
    for (const { list: { name }, marks } of search(all, () => false, q)) {
      const starts = [...graphemes.segment(name)].map((g) => g.index).filter((i) => i === 0 || !/^[\p{M}ﾞ]/u.test(name.slice(i)));
      const hits = wordsOf(q).flatMap((w) => indexesOf(fold(name), w).map((i) => [i, i + w.length] as const));
      const expected: [number, number][] = [];
      starts.forEach((start, n) => {
        const end = starts[n + 1] ?? name.length;
        const [from, to] = [fold(name.slice(0, start)).length, fold(name.slice(0, end)).length];
        if (!hits.some(([a, b]) => a < to && b > from)) return;
        const last = expected.at(-1);
        if (last?.[1] === start) last[1] = end;
        else expected.push([start, end]);
      });
      expect(marks).toEqual(expected);
    }
  }), { numRuns: 1000 });
});

it('finds any name by itself', () => {
  fc.assert(fc.property(fc.string({ unit: 'binary' }), (name) => {
    expect(names(name, name)).toEqual([name]);
  }), { numRuns: 1000 });
});

it.each([
  ['cafe', 'Café', [[0, 4]]],
  ['cafe', 'Cafe\u0301 x', [[0, 5]]],
  ['CAFÉ', 'my ｃａｆｅ', [[3, 7]]],
  ['fi', 'wiﬁ', [[2, 3]]],
  ['i', 'ﬁ', [[0, 1]]],
  ['strasse', 'Straße', [[0, 6]]],
  ['οδος', 'ΟΔΟΣ', [[0, 4]]],
  ['ガ', 'ｶﾞ', [[0, 2]]],
  ['က', 'ကာ\u200c', [[0, 3]]],
  ['tok o', 'Tokyo', [[0, 3], [4, 5]]],
  ['food tokyo', 'Tokyo — Food', [[0, 5], [8, 12]]],
  ['an', 'Banana', [[1, 5]]],
  ['pizza', '🍕Pizza', [[2, 7]]],
])('%s finds %s', (q, name, marks) => {
  expect(search([list(name)], () => false, q)).toEqual([{ list: list(name), marks }]);
});

it('ranks the start of the name, then the start of a word, then the rest', () => {
  expect(names('bar', 'Crowbar', 'Wine (Bars)', 'Rebar', 'Bars', 'My bar', 'Barcelona'))
    .toEqual(['Bars', 'Barcelona', 'Wine (Bars)', 'My bar', 'Crowbar', 'Rebar']);
});
