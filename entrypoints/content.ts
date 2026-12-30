import type { Mode } from '../lib/machine';
import { createMapsApi } from '../lib/maps/api';
import { onSavePress, openGoogleMenu, placeFromUrl } from '../lib/page';
import { isChanging, start, type Deps, type Session } from '../lib/run';
import type { Place } from '../lib/types';
import { createPicker } from '../lib/ui/picker';
import { toast } from '../lib/ui/toast';

export default defineContentScript({
  // No slash before the star: Google Maps also starts at /maps and /maps?q=…, then changes the URL without a reload.
  matches: ['https://www.google.com/maps*'],
  runAt: 'document_start',
  main(ctx) {
    const deps: Deps = {
      api: createMapsApi(document, fetch),
      picker: createPicker,
      toast,
      openList: (url, newTab) => (newTab ? window.open(url, '_blank', 'noopener') : location.assign(url)),
      googleMenu: () => {
        if (!openGoogleMenu(document)) toast("Couldn't open Google's menu, because its Save button isn't on screen.");
      },
    };
    let current: { session: Session; tag: Mode['tag']; fid: string | undefined } | undefined;

    const here = () => placeFromUrl(location.href);
    const close = () => {
      if (current?.session.open) current.session.send({ t: 'close' });
    };
    const show = (wanted: Mode['tag'], place: Place | null) => {
      const mode: Mode = wanted === 'save' && place ? { tag: 'save', place } : { tag: 'find' };
      if (current?.session.open && current.tag === mode.tag && current.fid === place?.fid) return;
      close();
      current = { session: start(mode, deps), tag: mode.tag, fid: place?.fid };
    };

    // Chrome does not tell an old copy that the extension was updated. Reading ctx.isValid is
    // what notices, and it aborts ctx.signal.
    const take = () => {
      const place = ctx.isValid ? here() : null;
      if (place) show('save', place);
      return place !== null;
    };
    onSavePress(window, take, ctx.signal);
    browser.runtime.onMessage.addListener(({ t }: { t: Mode['tag'] }) => {
      if (!ctx.isValid) return;
      const place = here();
      if (t === 'save' && !place && location.pathname.includes('/place/')) {
        toast("Couldn't tell which place this is. If it's a dropped pin, use Google's own Save button.");
      } else show(t, place);
    });
    ctx.addEventListener(window, 'beforeunload', (event) => {
      if (isChanging()) event.preventDefault();
    });

    // The browser itself fires this in every world once location.href has changed. Patching
    // history.pushState from here would miss the page's own calls.
    ctx.addEventListener(navigation, 'currententrychange', () => {
      if (current?.fid && current.fid !== here()?.fid) close();
    });
    ctx.onInvalidated(close);
  },
});
