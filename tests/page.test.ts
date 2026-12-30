// @vitest-environment happy-dom
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { onSavePress, openGoogleMenu, placeFromUrl } from '../lib/page';
import urls from './fixtures/urls.json';

const FERRY = 'https://www.google.com/maps/place/Ferry+Building/@37.7954425,-122.3936136,756m/data=!3m2!1e3!4b1!4m6!3m5!1s0x808580668e8f3159:0x6cf7a313d6a53ec7!8m2!3d37.7954425!4d-122.3936136!16zL20vMDV2dnds?hl=de&entry=ttu';

/** Builds "!4m3…" with the right count. */
const group = (index: number, ...inside: string[]) => {
  const fields = inside.join('');
  return `!${index}m${fields.split('!').length - 1}${fields}`;
};

describe('placeFromUrl', () => {
  const hex = fc.bigInt({ min: 1n, max: 2n ** 64n - 1n }).map((n) => `0x${n.toString(16)}`);
  const id = fc.tuple(hex, hex).map((p) => p.join(':'));
  const degrees = fc.tuple(fc.integer({ min: -180, max: 180 }), fc.stringMatching(/^(\.\d{1,9})?$/)).map((p) => p.join(''));
  const name = fc.oneof(
    fc.string({ unit: 'binary' }),
    fc.array(fc.constantFrom('+', '%', '%2F', '/', '\\', '?', '#', '&', '!1s', '!3m5', '0x1:0x2', '@', '.', ' ', '🍜', '👨‍👩‍👧', 'مقهى', 'קפה', '\u200f', 'é')).map((p) => p.join('')),
  );
  const encoded = name.map((n) => encodeURIComponent(n).replaceAll('%20', '+').replaceAll('!', '*21'));

  const previous = fc.tuple(id, encoded, degrees, degrees)
    .map(([fid, text, lat, lng]) => group(3, `!1s${fid}`, `!2s${text}`, group(8, `!3d${lat}`, `!4d${lng}`)));
  const { field } = fc.letrec<{ field: string }>((tie) => ({
    field: fc.oneof(
      { maxDepth: 4, withCrossShrink: true },
      fc.tuple(fc.nat(20), fc.constantFrom('s', 'z', 'e', 'b', 'd', 'y'), fc.oneof(id, encoded, degrees)).map(([n, type, v]) => `!${n}${type}${v}`),
      previous,
      fc.tuple(fc.nat(12), fc.array(tie('field'), { maxLength: 4 })).map(([n, inside]) => group(n, ...inside)),
    ),
  }));
  /** Any fields at all, except the ones that would make the group around them ambiguous. */
  const others = (reserved: RegExp) => fc.array(field.filter((f) => !reserved.test(f)), { maxLength: 3 }).map((all) => all.join(''));
  const beside = fc.tuple(others(/^!4m/), others(/^!3m/), others(/^!(1s|8m)/), others(/^!(3d|4d)/));

  const shown = fc.record({ fid: fc.option(fc.oneof(id, fc.constant('0x0:0x0'))), lat: degrees, lng: degrees, name });
  const data = (p: { fid: string | null; lat: string; lng: string }, before: string[], after: string[]) =>
    before[0] + group(4, before[1]!,
      group(3, before[2]!, p.fid ? `!1s${p.fid}` : '', after[2]!, group(8, before[3]!, `!3d${p.lat}`, `!4d${p.lng}`, after[3]!)),
      after[1]!) + after[0];

  it('returns the open place, or null for a pin, whatever is beside it', () => {
    fc.assert(fc.property(
      shown, beside, beside, degrees, fc.constantFrom('', '/u/0', '/u/1'), fc.constantFrom('', '?hl=ar&entry=ttu', '#top'),
      (p, before, after, view, account, end) => {
        const path = encodeURIComponent(p.name).replaceAll('%20', '+');
        const url = `https://www.google.com/maps${account}/place/${path}/@${view},${view},17z/data=${data(p, before, after)}${end}`;
        expect(placeFromUrl(url)).toEqual(p.fid && p.fid !== '0x0:0x0' ? p : null);
      },
    ), { numRuns: 2000 });
  });

  it('returns null when fields are missing from the end', () => {
    fc.assert(fc.property(shown, beside, beside, fc.nat(), (p, before, after, cut) => {
      const fields = data(p, before, ['', ...after.slice(1)]).split('!');
      const kept = fields.slice(0, 1 + (cut % (fields.length - 1))).join('!');
      expect(placeFromUrl(`https://www.google.com/maps/place/A/data=${kept}`)).toBeNull();
    }), { numRuns: 1000 });
  });

  it('never throws', () => {
    const scrap = fc.constantFrom('https://www.google.com', '/maps', '/place/', '/', '%', '%FF', '\ud800', '@1,2,3z/', 'data=', '!4m6', '!3m5', '!1s0x1:0x2', '!8m2!3d1!4d2', '!', '?', '+');
    const cut = fc.tuple(fc.nat(FERRY.length), fc.nat(9), fc.oneof(scrap, fc.string({ unit: 'binary' })))
      .map(([at, drop, put]) => FERRY.slice(0, at) + put + FERRY.slice(at + drop));
    fc.assert(fc.property(fc.oneof(fc.string({ unit: 'binary' }), fc.array(scrap).map((s) => s.join('')), cut), (url) => {
      placeFromUrl(url);
    }), { numRuns: 2000 });
    const deep = Array.from({ length: 1e5 }, (_, i) => `!1m${1e5 - 1 - i}`).join('');
    expect(placeFromUrl(FERRY.replace(/!.*/, deep))).toBeNull();
  });

  it.each(urls)('$case', ({ url, place }) => {
    expect(placeFromUrl(url)).toEqual(place);
  });

  it.each([
    ['a plain map', 'https://www.google.com/maps/@37.79,-122.39,15z?entry=ttu'],
    ['directions', FERRY.replace('/place/', '/dir/Home/')],
    ['no data', FERRY.replace(/\/data.*/, '')],
    ['a broken name', FERRY.replace('Ferry+Building', '100%')],
    ['a nested count larger than its group', FERRY.replace('!4m6', '!4m9').replace('?', '!1m1!3m1!1sx?')],
    ['a count that is not a number', FERRY.replace('!4m6', '!4m7').replace('?', '!1mx?')],
    ['two open places', FERRY.replace('!4m6', '!4m12!3m5!1s0x1:0x2!8m2!3d1!4d2!16sx')],
  ])('returns null for %s', (_, url) => {
    expect(url).not.toBe(FERRY);
    expect(placeFromUrl(url)).toBeNull();
  });
});

describe('onSavePress', () => {
  /** Presses the button, or the icon inside it, and reports what happened. `isTrusted` is plain data in happy-dom. */
  function press(jslog: string | null, { trusted = true, button = 0, icon = false, taken = true, stop = false }) {
    document.body.innerHTML = '<button><span></span></button>';
    const save = document.querySelector('button')!;
    if (jslog !== null) save.setAttribute('jslog', jslog);
    const take = vi.fn(() => taken);
    const google = vi.fn();
    const ours = new AbortController();
    onSavePress(window, take, ours.signal);
    window.addEventListener('click', google, { capture: true, once: true });
    if (stop) ours.abort();
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button });
    Object.defineProperty(click, 'isTrusted', { value: trusted });
    (icon ? save.firstElementChild! : save).dispatchEvent(click);
    ours.abort();
    window.removeEventListener('click', google, { capture: true });
    return { asked: take.mock.calls.length, google: google.mock.calls.length, prevented: click.defaultPrevented };
  }

  const untouched = { asked: 0, google: 1, prevented: false };
  const logs = ['13535;track:click', '279285;x', '13535', '135350;x', '1;13535;', ' 13535;', '', null];
  const flags = [true, false];

  it('takes a real press of Save or Saved and leaves every other click alone', () => {
    for (const jslog of logs) for (const trusted of flags) for (const button of [0, 1, 2]) for (const icon of flags) for (const taken of flags) {
      const isSave = trusted && button === 0 && (jslog === logs[0] || jslog === logs[1]);
      expect(press(jslog, { trusted, button, icon, taken }), JSON.stringify({ jslog, trusted, button, icon, taken }))
        .toEqual(isSave ? { asked: 1, google: taken ? 0 : 1, prevented: taken } : untouched);
    }
  });

  it('stops listening when aborted', () => {
    expect(press('13535;x', { stop: true })).toEqual(untouched);
  });
});

describe('openGoogleMenu', () => {
  it('clicks the first visible Save or Saved button, and our own listener lets that click through', () => {
    const states = ['', 'display: none', 'visibility: hidden'];
    const logs = ['13535;x', '279285;x', '135350;x'];
    const kinds = logs.flatMap((jslog) => states.map((style) => ({ jslog, style, works: jslog !== logs[2] && style === '' })));
    for (const a of kinds) for (const b of kinds) {
      document.body.innerHTML = [a, b].map((k) => `<div style="${k.style}"><button jslog="${k.jslog}"></button></div>`).join('');
      const clicked: number[] = [];
      const take = vi.fn(() => true);
      const ours = new AbortController();
      onSavePress(window, take, ours.signal);
      document.querySelectorAll('button').forEach((el, i) => el.addEventListener('click', () => clicked.push(i)));
      const first = [a, b].findIndex((k) => k.works);
      expect(openGoogleMenu(document), JSON.stringify([a, b])).toBe(first >= 0);
      expect(clicked).toEqual(first >= 0 ? [first] : []);
      expect(take).not.toHaveBeenCalled();
      ours.abort();
    }
  });
});
