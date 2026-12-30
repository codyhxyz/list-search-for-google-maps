/**
 * Chrome Web Store screenshot configuration.
 *
 * This is the form you fill out per-extension. The screenshot renderer and
 * capture pipeline read from this array; there is no other place to configure
 * which screenshots get produced.
 *
 * Principles encoded in the type:
 *
 * - Every screenshot is 1280×800 (Chrome Web Store's recommended size).
 * - `surface` picks the extension context being framed (popup, sidepanel,
 *   options, welcome, or a content-script-in-page shot). The `BrowserFrame`
 *   component adjusts its chrome to match (narrow popup vs. full tab).
 * - `headline` + `subhead` are the copy overlay. Keep them short — this is
 *   not app-store-scale typography, it's a desktop 1280px frame.
 * - `theme` is light or dark. Each shot picks one; don't try to do both per
 *   entry. Add a second config entry if you want a dark variant.
 * - `browserUrl` is the URL shown in the frame's address bar. For popup /
 *   sidepanel / welcome shots, pick something representative of where the
 *   user would actually see them.
 *
 * To draw them: from the repo root, `npm run screenshots`.
 */

/**
 * Built extension surfaces the factory can auto-render via iframe (rung 1
 * of the screenshot fallback ladder — see docs/07-fallback-ladders.md).
 *
 * The convention is one-to-one with WXT output: surface `popup` looks for
 * `.output/chrome-mv3/popup.html`, `newtab` for `newtab.html`, etc. Add a
 * value here when WXT starts emitting a new surface kind.
 *
 * `content-in-page` is the only non-built surface — it has no HTML file
 * because it's injected into third-party pages. It always falls to rung 3
 * (concept card) unless the user drops a hand-captured PNG at the output
 * path. The validator surfaces that explicitly.
 */
export type ScreenshotSurface =
  | 'popup'
  | 'sidepanel'
  | 'options'
  | 'welcome'
  | 'newtab'
  | 'content-in-page';

export type ScreenshotTheme = 'light' | 'dark';

export interface ScreenshotConfig {
  /** Stable id. Used as filename (`<id>.png`) and in URL routes. */
  id: string;
  /** Which extension surface this screenshot frames. */
  surface: ScreenshotSurface;
  /** Light or dark browser frame + overlay palette. */
  theme: ScreenshotTheme;
  /**
   * Overlay headline. One short line — keep under 60 chars.
   * Shipping example: "Never miss a PR review again."
   */
  headline: string;
  /**
   * Overlay subhead. One clarifying sentence — keep under 120 chars.
   * Shipping example: "Highlights reviewers you've missed across every repo."
   */
  subhead: string;
  /**
   * URL shown in the fake address bar. Should be representative of where
   * the user would see this surface in practice. For popup/sidepanel shots,
   * pick the active tab's URL, not the extension URL.
   */
  browserUrl?: string;
}

/** `screenshots/stage.mts` draws each of these into `.output/screenshots/`. */
export const screenshots: ScreenshotConfig[] = [
  {
    id: 'search',
    surface: 'content-in-page',
    theme: 'dark',
    headline: 'Search your lists when you save a place',
    subhead: 'A few letters instead of a long scroll.',
  },
  {
    id: 'any-order',
    surface: 'content-in-page',
    theme: 'dark',
    headline: 'Words in any order',
    subhead: 'Half a name is enough, and accents don’t matter.',
  },
  {
    id: 'several-lists',
    surface: 'content-in-page',
    theme: 'dark',
    headline: 'Several lists in one go',
    subhead: 'The picker stays open, and every save has an undo.',
  },
  {
    id: 'new-list',
    surface: 'content-in-page',
    theme: 'dark',
    headline: 'No match? A new list',
    subhead: 'Private, and already named with what you typed.',
  },
  {
    id: 'find-a-list',
    surface: 'content-in-page',
    theme: 'dark',
    headline: 'Any list, by name',
    subhead: 'Alt+P on Google Maps, or Option+P on a Mac.',
  },
];
