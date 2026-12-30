// Films the welcome page and the picker, one picture per frame. Run it from the repo root: npx tsx screenshots/film.mts
// It writes docs/demo.gif for the README and .output/videos/demo.mp4 for the store, with ffmpeg.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { draw, scene, show, social } from './set.mts';

const FPS = 20;
const dir = mkdtempSync(join(tmpdir(), 'list-search-film-'));
let frame = 0;
let opening = 0;

const camera = async (page: Page) => {
  await page.bringToFront();
  await page.setViewportSize({ width: 1280, height: 720 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1.5, mobile: false });
  return async (frames = 1) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
    for (let i = 0; i < frames; i++) writeFileSync(join(dir, `${String(frame++).padStart(4, '0')}.png`), data, 'base64');
  };
};

await show(async (s) => {
  const { welcome: page } = s;
  await page.emulateMedia({ colorScheme: 'dark' });
  const shoot = await camera(page);
  // A pointer to see, and transitions that wait for the camera.
  await page.evaluate(`{
    const pointer = document.createElement('div');
    pointer.style.cssText = 'position:fixed;left:0;top:0;z-index:99;pointer-events:none;filter:drop-shadow(0 1px 2px #0008)';
    pointer.innerHTML = '<svg viewBox="0 0 24 24" width="32"><path d="M5 2.5v16.2l4.2-3.9 2.7 6.2 2.9-1.3-2.7-6.1h5.6Z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>';
    document.body.append(pointer);
    const seen = new Set();
    tick = (x, y, down) => {
      pointer.style.transform = 'translate(' + (x - 6) + 'px,' + (y - 3) + 'px) scale(' + (down ? .86 : 1) + ')';
      for (const a of document.getAnimations()) {
        if (!(a instanceof CSSTransition)) continue;
        a.pause();
        const next = seen.has(a) ? a.currentTime + ${1000 / FPS} : 0;
        seen.add(a);
        if (next < a.effect.getComputedTiming().endTime) a.currentTime = next; else a.finish();
      }
    };
  }`);
  const home = { x: 170, y: 500 };
  let at = home;
  const move = async (to: typeof home, down = false) => {
    at = to;
    await page.mouse.move(at.x, at.y);
    await page.evaluate(`tick(${at.x}, ${at.y}, ${down})`);
    await shoot();
  };
  const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
  const glide = async (to: typeof home, frames: number) => {
    const from = at;
    for (let i = 1; i <= frames; i++) await move({ x: from.x + (to.x - from.x) * ease(i / frames), y: from.y + (to.y - from.y) * ease(i / frames) });
  };
  const rest = async (frames: number) => { for (let i = 0; i < frames; i++) await move(at); };

  await rest(6);
  await page.mouse.down();
  for (let i = 1; i <= 56; i++) { // once around, so that the GIF loops
    const turn = 2 * Math.PI * ease(i / 56);
    await move({ x: home.x + 125 * (1 - Math.cos(turn)), y: home.y - 105 * Math.sin(turn) }, true);
  }
  await page.mouse.up();
  await page.waitForTimeout(120);
  const link = (await page.locator('.google').boundingBox())!;
  await glide({ x: link.x + link.width * 0.64, y: link.y + link.height * 0.55 }, 14);
  await rest(26);
  await glide(home, 14);
  await rest(12);
  opening = frame;

  const film = await camera(s.page);
  await draw(s, scene('Words in any order', 'Half a name is enough, and accents don’t matter.'));
  await s.pressSave();
  await s.see('Ramen');
  await s.page.waitForTimeout(300);
  await film(18);
  for (const letter of 'tokyo coffee') {
    await s.page.keyboard.type(letter);
    await s.page.waitForTimeout(50);
    await film(2);
  }
  await film(14);
  await s.key('Enter');
  await s.see('Saved to Coffee in Tokyo');
  await s.page.waitForTimeout(250);
  await film(30);
  await s.key('Escape');
  await s.shut();
  await draw(s, social);
  await s.page.waitForTimeout(200);
  await film(40);
});

mkdirSync('.output/videos', { recursive: true });
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(dir, '%04d.png'), ...args]);
ffmpeg('-c:v', 'libx264', '-crf', '18', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '.output/videos/demo.mp4');
ffmpeg('-frames:v', String(opening), '-vf', 'fps=15,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', 'docs/demo.gif');
if (!process.env.KEEP) rmSync(dir, { recursive: true }); else console.log(dir, opening, frame);
