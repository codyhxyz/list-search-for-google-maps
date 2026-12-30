import type { Place } from './types';

type Field = { readonly tag: string; readonly value: string; readonly inside: Field[] };

const PLACE_PATH = /^https?:\/\/[^/?#]+\/maps(?:\/u\/\d+)?\/place\/([^/?#]*)\/(?:@[^/?#]*\/)?data=!([^/?#]*)/;
const FIELD = /^(\d+(?:m(?=\d+$)|[a-ln-z]))(.*)$/;
const FEATURE_ID = /^0x[\da-f]+:0x(?!0+$)[\da-f]+$/;
const DEGREES = /^-?\d+(?:\.\d+)?$/;

/** Reads "4m2!3m1!1sx" into a tree. In "4m2" the 2 counts every field in the group, nested ones included. Null when a count does not fit. */
function readFields(data: string): Field[] | null {
  const parts = data.split('!');
  const top: Field[] = [];
  const open = [{ inside: top, end: parts.length }];
  for (const [i, part] of parts.entries()) {
    while (open.at(-1)!.end === i) open.pop();
    const group = open.at(-1)!;
    const [, tag, value] = FIELD.exec(part) ?? [];
    if (tag === undefined || value === undefined) return null;
    const inside: Field[] = [];
    group.inside.push({ tag, value, inside });
    if (tag.endsWith('m')) open.push({ inside, end: i + 1 + Number(value) });
    if (open.at(-1)!.end > group.end) return null;
  }
  return top;
}

function only(fields: Field[] | null | undefined, tag: string): Field | undefined {
  const [field, another] = fields?.filter((f) => f.tag === tag) ?? [];
  return another ? undefined : field;
}

/** The place a Google Maps URL shows, or null when it shows none we can save. */
export function placeFromUrl(url: string): Place | null {
  const [, name, data] = PLACE_PATH.exec(url) ?? [];
  if (name === undefined || data === undefined) return null;
  // Groups beside this "3m" describe where the user came from, and can hold another place's ID.
  const place = only(only(readFields(data), '4m')?.inside, '3m')?.inside;
  const point = only(place, '8m')?.inside;
  const fid = only(place, '1s')?.value ?? '';
  const lat = only(point, '3d')?.value ?? '';
  const lng = only(point, '4d')?.value ?? '';
  if (!FEATURE_ID.test(fid) || !DEGREES.test(lat) || !DEGREES.test(lng)) return null;
  try {
    return { fid, lat, lng, name: decodeURIComponent(name.replaceAll('+', ' ')) };
  } catch {
    return null;
  }
}

// Google's own numbers for Save and Saved. Labels and class names change with language and release; these do not.
const SAVE_BUTTON = 'button[jslog^="13535;"], button[jslog^="279285;"]';

/** Calls `take` when the user presses Google's Save button. If it returns true, Google's menu stays shut. */
export function onSavePress(target: Window, take: () => boolean, signal: AbortSignal): void {
  target.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted || event.button !== 0 || !(event.target instanceof Element)) return;
      if (!event.target.closest(SAVE_BUTTON) || !take()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    { capture: true, signal },
  );
}

/** Opens Google's own Save menu. `onSavePress` ignores this click because it is not trusted. */
export function openGoogleMenu(page: Document): boolean {
  const buttons = page.querySelectorAll<HTMLButtonElement>(SAVE_BUTTON);
  const button = [...buttons].find((b) => b.checkVisibility({ visibilityProperty: true }));
  button?.click();
  return button !== undefined;
}
