/**
 * Chrome Web Store launch-video configuration.
 *
 * The factory ships video on by default. Taste decision (ARCHITECTURE.md →
 * Planned extensions → cws-video): extensions with a promo video convert
 * markedly better on CWS, and the same asset doubles as a launch asset for
 * ProductHunt, Twitter, LinkedIn, etc. One video, many surfaces.
 *
 * To generate: invoke the `/cws-video` skill (which wraps
 * `heygen-com/hyperframes`). Install the external skill with:
 *   npx skills add heygen-com/hyperframes
 *
 * To strip video entirely (you genuinely don't want one):
 *   rm -rf video/
 * The `ship-ready-video` validator rule no-ops on an absent `video/` folder,
 * matching how `screenshots/` is handled.
 *
 * Principles encoded in the type:
 *
 * - `hook` is the one-sentence line that appears on-screen in the first 3
 *   seconds AND is spoken (if you have a voiceover). Concrete benefit, not
 *   feature list. "Highlights PRs you've been asked to review" — not "GitHub
 *   productivity tool."
 * - `beats` is 3–5 timed segments. Classic 30-second structure:
 *     0–3s hook  ·  3–15s problem + solution  ·  15–25s key features  ·  25–30s CTA
 *   Longer launch videos (60–90s) stretch each beat, same arc.
 * - `exports` drives how many files hyperframes emits. Pick whichever targets
 *   you'll actually use — generating all four is fine (they reuse the same
 *   source) but keeps the output dir clean if you scope to just CWS at first.
 * - `brand` is optional. Leave empty to use hyperframes' reasonable defaults.
 *
 * To film it: from the repo root, `npm run film`.
 */

export type VideoExportTarget = {
  /** CWS listing promo video embed. Cap: 30 seconds. Uploaded to YouTube. */
  cws?: boolean;
  /** ProductHunt launch video. Sweet spot: 60 seconds. MP4. */
  productHunt?: boolean;
  /** Twitter / LinkedIn horizontal (16:9). 60s MP4. */
  socialHorizontal?: boolean;
  /** Instagram / TikTok / Shorts vertical (9:16). 30s MP4. */
  socialVertical?: boolean;
};

export interface VideoBeat {
  /** Stable id. Used for referencing in hyperframes output / edits. */
  id: string;
  /** Seconds from start. Beats should be in strictly-increasing order. */
  startAt: number;
  /** On-screen caption / subtitle for this beat. One line, ~8 words. */
  caption: string;
  /**
   * What to show visually. Free text — hyperframes interprets this as a
   * direction (e.g., "popup opens over a GitHub PR page, yellow highlight
   * pulses on reviewer avatar"). Be specific enough that a human director
   * could shoot it.
   */
  visual: string;
  /**
   * Optional voiceover line. Omit for silent / captions-only video.
   * One sentence. Reads at ~2 words per second at a normal pace.
   */
  narration?: string;
}

export interface VideoBrand {
  /** Path to a logo image (SVG or PNG) relative to the repo root. */
  logoPath?: string;
  /** Primary brand color as a hex string (e.g., "#3B82F6"). */
  primaryColor?: string;
  /**
   * Hyperframes voice id for narration (e.g., "en-US-casual-female").
   * Leave undefined to use hyperframes' default.
   */
  voice?: string;
}

export interface VideoConfig {
  /**
   * Target length in seconds. CWS caps embedded promo at 30s. ProductHunt /
   * social usually works best at 60s. Longer than 90s starts losing attention.
   */
  targetLengthSeconds: 30 | 60 | 90;
  /**
   * Name of the extension as it should appear in the video. This is NOT
   * the manifest.name — it's the marketing form (often the same, sometimes
   * cleaner — e.g. manifest.name="PR Reviewer Highlighter" →
   * video.extensionName="PR Highlighter").
   */
  extensionName: string;
  /**
   * One-sentence hook. First 3 seconds of the video. Concrete benefit.
   * Good: "Highlights PRs you've been asked to review."
   * Bad: "The productivity tool you've been waiting for."
   */
  hook: string;
  /**
   * 3–5 beats covering the arc. See file header for the 30-second structure.
   */
  beats: VideoBeat[];
  /** Which export targets hyperframes should produce. */
  exports: VideoExportTarget;
  /** Optional brand customization. */
  brand?: VideoBrand;
}

/** `screenshots/film.mts` films this into `.output/videos/`, from the built extension. */
export const video: VideoConfig = {
  targetLengthSeconds: 30,
  extensionName: 'List Search for Google Maps',
  hook: 'Search your lists when you save a place',
  beats: [
    {
      id: 'map',
      startAt: 0,
      caption: 'Search your lists when you save a place',
      visual: 'The welcome page. A pointer drags the city, then reaches the Google Maps link, and its colors flood the map.',
    },
    {
      id: 'search',
      startAt: 6,
      caption: 'Words in any order',
      visual: 'The picker on a place. "tokyo coffee" is typed, Coffee in Tokyo is the one list left, and Enter saves to it.',
    },
    {
      id: 'name',
      startAt: 11,
      caption: 'List Search for Google Maps',
      visual: 'The link preview: the name, and a window in the map with a search in it.',
    },
  ],
  exports: { cws: true },
};
