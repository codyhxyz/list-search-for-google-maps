/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Place } from '../../lib/types';
import { calm, FakeGoogle, trueList, type Fault, type Options } from '../fake-google';
import urls from '../fixtures/urls.json' with { type: 'json' };
import { stage, type Stage } from './harness';

const fixture = (start: string) => urls.find((u) => u.case.startsWith(start))!;
const BOOKS = fixture('opened directly').place as Place;
const MILL: Place = { fid: '0x80bb22cc33dd44ee:0x1a2b3c4d5e6f7081', lat: '40.1', lng: '-75.7', name: 'Old Mill Museum' };
const MAPS = 'https://www.google.com/maps';
const books = fixture('opened directly').url;
const mill = `${MAPS}/place/Old+Mill+Museum/@40.1,-75.7,17z/data=!4m6!3m5!1s${MILL.fid}!8m2!3d40.1!4d-75.7!16zL20vMDFhYmNk`;
const LINKS = {
  'Old Mill Museum': mill,
  // As Maps writes it when the museum was open before: the museum's ID comes first.
  'Lantern Street Books': fixture('another place clicked').url,
  'Dropped pin': fixture('dropped pin while').url,
};
const [FAVORITES, RAMEN, PARKS] = ['FixtureFavorites', 'FixtureRamen', 'FixtureParks'];
const LISTS = [
  trueList(1, FAVORITES, 'Favorites', 5),
  trueList(2, 'FixtureWantToGo', 'Want to go', 4),
  trueList(3, RAMEN, 'Ramen', 3, { emoji: '🍜', others: 6 }),
  trueList(3, PARKS, 'Parks', 2, { privacy: 2 }),
  trueList(3, 'FixtureRainyDays', 'Rainy days', 1),
];

const scene = (name: string, url: string, play: (s: Stage) => Promise<void>, options: Partial<Options> = {}) =>
  test(name, () => stage(url, LINKS, { lists: LISTS, ...options }, play));

/** Opens the picker with Google's Save button, and waits for the lists. */
async function open(s: Stage, title = BOOKS.name): Promise<void> {
  await s.pressSave();
  await s.see(title, 'Ramen');
  assert.equal(await s.googleMenu(), false, "Google's menu is open too");
}
async function save(s: Stage, name: string): Promise<void> {
  await s.type(name);
  await s.key('Enter');
  await s.see(`Saved to ${name}`);
  await s.type('');
}

describe('the built extension on a fake Google Maps', { concurrency: 6 }, () => {
  scene('1 save with the keyboard, then with the mouse, undo, and remove', books, async (s) => {
    await open(s);
    await s.shot('1-open');
    await save(s, 'Ramen');
    await s.shot('1-saved');
    await s.truth(BOOKS.fid, 'Ramen');
    await s.click('Parks', 2); // a double click is one decision
    await s.see('Saved to Parks');
    await s.truth(BOOKS.fid, 'Ramen', 'Parks');
    await s.shot('1-two-lists');
    await s.click('Undo');
    await s.truth(BOOKS.fid, 'Ramen');
    await s.key('Escape');
    await s.shut();

    await open(s);
    await s.truth(BOOKS.fid, 'Ramen');
    await s.click('Ramen');
    await s.see('Remove this place from Ramen? Any note', 'Remove?');
    await s.shot('1-confirm');
    await s.truth(BOOKS.fid, 'Ramen');
    await s.click('Remove');
    await s.see('Removed from Ramen');
    await s.truth(BOOKS.fid);
    assert.equal(await s.googleMenu(), false);
    await s.shot('1-removed');
    const gone = async () => !(await s.screen()).includes('(Undo)');
    await s.until('Undo is gone', gone, 10_000);
    await s.shot('1-quiet');
    await s.key('ControlOrMeta+Z');
    await s.truth(BOOKS.fid, 'Ramen');
  });

  for (const start of [MAPS, `${MAPS}?q=x`]) {
    scene(`2 start at ${start.slice(22)}, and open the place later`, start, async (s) => {
      await s.go('Lantern Street Books');
      await open(s);
      await save(s, 'Ramen');
      await s.key('Escape');
      await s.shut();
      await open(s);
      await s.truth(BOOKS.fid, 'Ramen');
    });
  }

  scene('3 a second place after a first', mill, async (s) => {
    await open(s, MILL.name);
    await save(s, 'Parks');
    await s.page.mouse.click(1000, 600); // outside the picker
    await s.shut();
    await s.go('Lantern Street Books');
    await open(s);
    await save(s, 'Ramen');
    await s.truth(BOOKS.fid, 'Ramen');
    assert.deepEqual([s.google.has(PARKS, MILL.fid), s.google.has(RAMEN, MILL.fid)], [true, false], 'lists of the first place');
    await s.page.goBack();
    await s.shut();
    await open(s, MILL.name);
    await s.truth(MILL.fid, 'Parks');
  });

  scene('4 reopen while Google still gives old answers', books, async (s) => {
    s.google.usual = { ...s.google.usual, lag: 16_000 };
    await open(s);
    await save(s, 'Ramen');
    await s.key('Escape');
    await s.page.evaluate(`document.querySelector('#save').setAttribute('jslog', '279285; track:click;')`); // Google's Saved button
    await open(s);
    await s.truth(BOOKS.fid, 'Ramen');
    await s.click('Ramen');
    await s.click('Remove');
    await s.see('Removed from Ramen');
    await s.key('Escape');
    await open(s);
    await s.truth(BOOKS.fid);
  });

  scene('4 reopen before the save has reached Google', books, async (s) => {
    await open(s);
    s.google.plans = [{ ...calm, delay: 800 }];
    await s.type('Ramen');
    await s.key('Enter');
    await s.key('Escape');
    await s.shut();
    await open(s);
    await s.until('Google holds it', async () => s.google.has(RAMEN, BOOKS.fid));
    await s.page.waitForTimeout(800);
    await s.truth(BOOKS.fid, 'Ramen');
  });

  scene('5 no match, then create that list', books, async (s) => {
    const name = 'Crêpes & *more* 100%!';
    s.google.usual = { ...s.google.usual, lag: 16_000 };
    await open(s);
    await s.type(name);
    await s.see(`No list matches “${name}”.`, `(Create “${name}”)`);
    await s.shot('5-no-match');
    await s.key('Enter');
    await s.see(`[List name: ${name}|]`);
    await s.shot('5-form');
    await s.key('Enter');
    await s.see(`Saved to ${name}`);
    await s.shot('5-created');
    await s.key('Escape');
    await open(s);
    await s.truth(BOOKS.fid, name);
    assert.equal(s.google.log.filter((r) => r === 'create').length, 1);
  });

  const OFFLINE = "Google can't be reached right now";
  const BUSY = 'Google is getting too many requests';
  const STRANGE = "Google's answer didn't make sense to this extension";
  /** From now on Google works like this. `landed`: a request takes effect even if its answer is bad. */
  const make = async (s: Stage, how: Fault | 'offline' | 'signed out' | 'fine', landed = false) => {
    await s.page.context().setOffline(how === 'offline');
    s.google.signedIn = how !== 'signed out';
    const fault = how === 'offline' || how === 'signed out' || how === 'fine' ? null : how;
    s.google.usual = { ...calm, delay: 60, fault, landed, strange: `)]}'\n{"new":"shape"}` };
  };

  scene('6 the lists cannot be loaded', books, async (s) => {
    for (const [how, why] of [
      ['offline', OFFLINE], [429, BUSY], ['sorry', BUSY], ['strange', STRANGE], [500, STRANGE], ['signed out', "you're signed out of Google"],
    ] as const) {
      await make(s, how);
      await s.pressSave();
      await s.see(`Couldn't load your lists: ${why}.`);
      assert.doesNotMatch(await s.screen(), /✓/, `${how}: something looks saved`);
      if (how === 'signed out') await s.shot('6-signed-out');
      await make(s, 'fine');
      await s.click('Try again');
      await s.see('Ramen');
      await s.truth(BOOKS.fid);
      await s.key('Escape');
      await s.shut();
    }
  });

  for (const landed of [false, true]) {
    scene(`6 a save gets a bad answer, and ${landed ? 'landed all the same' : 'did not land'}`, books, async (s) => {
      for (const [how, why] of [[landed ? 'answer lost' : 'offline', OFFLINE], [429, BUSY], ['sorry', BUSY], ['strange', STRANGE], [500, STRANGE]] as const) {
        await open(s);
        await make(s, how, landed);
        // A save goes out only after a good answer to whether the place is in the list already.
        if (landed) s.google.plans = [{ ...calm, delay: 60 }, s.google.usual];
        await s.click('Ramen');
        await s.see(`Couldn't save: ${why}. Click to try again.`, `Couldn't check your lists: ${why}.`);
        assert.doesNotMatch(await s.screen(), /✓/, `${how}: something looks saved`);
        if (how === 'offline') await s.shot('6-save-offline');
        await make(s, 'fine');
        await s.click('Try again');
        await s.truth(BOOKS.fid, ...(landed ? ['Ramen'] : []));
        s.google.put(RAMEN, BOOKS, false);
        await s.page.reload();
      }
    });
  }

  scene('6 tokens: a refused one is reported, and the next try has a new one', books, async (s) => {
    await open(s);
    s.google.expireTokens();
    await s.click('Ramen');
    await s.see(`Couldn't save: ${STRANGE}. Click to try again.`);
    await s.truth(BOOKS.fid);
    await s.click('Ramen');
    await s.see('Saved to Ramen');
    await s.truth(BOOKS.fid, 'Ramen');
  });

  scene('6 Google says no to one list', books, async (s) => {
    await open(s);
    await s.click('Ramen');
    await s.see("Couldn't save: Google didn't allow it. Click to try again.");
    await s.truth(BOOKS.fid);
  }, { lists: LISTS.map((l) => (l.id === RAMEN ? { ...l, locked: true } : l)) });

  scene('7 close while a save is on its way', books, async (s) => {
    await open(s);
    s.google.plans = [{ ...calm, delay: 1000 }];
    await s.click('Ramen');
    await s.see('Saving…');
    await s.key('Escape');
    await s.shut();
    assert.equal(s.google.has(RAMEN, BOOKS.fid), false, 'the save was over before the picker shut');
    await s.until('Google holds it', async () => s.google.has(RAMEN, BOOKS.fid));

    await open(s);
    s.google.usual = { ...calm, delay: 600, fault: 429, landed: false };
    await s.click('Parks');
    await s.see('Saving…');
    await s.key('Escape');
    await s.shut();
    await s.see("TOAST Couldn't save to Parks: Google is getting too many requests.");
    await s.shot('7-toast');
    assert.equal(s.google.has(PARKS, BOOKS.fid), false);
  });

  scene('8 keys stay ours, and Escape closes one thing at a time', books, async (s) => {
    await s.key('s');
    const before = await s.heard();
    assert.deepEqual(before, ['keydown s', 'keypress s', 'keyup s'], "the page's own shortcuts work without us");
    await open(s);
    await s.type('jk/+-?');
    await s.type('ramen');
    for (const key of ['ArrowDown', 'ArrowUp', 'PageDown', 'Tab', 'Shift+Tab', 'Enter']) await s.key(key);
    await s.see('Saved to Ramen');
    await s.key('Escape');
    await s.shut();

    await open(s);
    await s.click('Ramen');
    await s.see('Remove this place from Ramen?');
    await s.key('Escape');
    await s.see('(New list)');
    assert.doesNotMatch(await s.screen(), /Remove this place/);
    await s.click('New list');
    await s.see('[List name: |]');
    await s.page.keyboard.type('s');
    await s.see('[List name: s|]');
    await s.key('Escape');
    await s.see('(New list)', '[Search your lists: |]');
    await s.key('Escape');
    await s.shut();
    assert.deepEqual(await s.heard(), before, 'keys that reached the page while our picker was open');
    await s.key('s');
    assert.equal((await s.heard()).length, 6, "the page's shortcuts work again");
  });

  scene("9 Google's Save button, pressed with the keyboard", books, async (s) => {
    await s.page.focus('#save');
    await s.key('Enter');
    await s.see('Ramen');
    await s.truth(BOOKS.fid);
    assert.equal(await s.googleMenu(), false);
  });

  for (const [what, link] of [['nothing', null], ['a dropped pin', 'Dropped pin']] as const) {
    scene(`10 Save with ${what} open is Google's`, link ? mill : MAPS, async (s) => {
      if (link) await s.go(link);
      await s.pressSave();
      assert.equal(await s.googleMenu(), true);
      assert.equal(await s.screen(), '');
      assert.deepEqual(s.google.log, ['page']);
    });
  }

  scene('11 commands, opening a list, and the welcome page', books, async (s) => {
    await s.welcome.setViewportSize({ width: 1280, height: 600 });
    assert.match(await s.welcome.innerText('main'), /Search your lists when you save a place/);
    assert.ok(await s.welcome.evaluate('document.documentElement.scrollHeight <= innerHeight'), 'the welcome page scrolls');
    await s.welcome.click('text="Keybinds"');
    assert.match(await s.welcome.innerText('#keybinds'), /Save this place to a list\s+(⌥|Alt\+)S\s+Find one of your lists\s+(⌥|Alt\+)P/);
    await s.welcome.keyboard.press('Escape');
    assert.equal(await s.welcome.isVisible('#keybinds'), false);
    // The drag rests on how Chrome happens to resize boxes, so a new Chrome could take it away.
    const city = () => s.welcome.locator('.city object').boundingBox();
    const { mouse } = s.welcome;
    const before = (await city())!;
    await mouse.move(100, 300);
    await mouse.down();
    await mouse.move(220, 240, { steps: 6 });
    await mouse.up();
    await mouse.move(300, 300);
    const after = (await city())!;
    assert.deepEqual([after.x - before.x, after.y - before.y].map(Math.round), [120, -60], 'the map follows the pointer');
    const count = s.page.context().pages().length;
    await s.command('save');
    await s.see(BOOKS.name, 'Ramen', '(New list)');
    await s.command('find');
    await s.see('Your lists', 'Ramen');
    assert.doesNotMatch(await s.screen(), /New list|Lantern/);
    await s.shot('11-find');
    await s.type('ramen');
    await s.key('Enter');
    await s.page.waitForURL(`${MAPS}/placelists/list/${RAMEN}`);
    // Without a place, the icon can only find a list.
    await s.command('icon');
    await s.see('Your lists', 'Parks');
    await s.type('parks');
    const [tab] = await Promise.all([s.page.context().waitForEvent('page'), s.key('ControlOrMeta+Enter')]);
    await tab.waitForURL(`${MAPS}/placelists/list/${PARKS}`);
    assert.equal(s.page.context().pages().length, count + 1, 'tabs');
    assert.deepEqual(s.google.log.filter((r) => /item|create/.test(r)), []);
  });

  scene('12 the second account', `${MAPS}/u/1/${books.slice(MAPS.length + 1)}`, async (s) => {
    await open(s);
    await save(s, 'Ramen');
    await s.truth(BOOKS.fid, 'Ramen');
    const [, ...requests] = s.asked;
    assert.deepEqual([...new Set(requests.map((url) => url.searchParams.get('authuser')))], ['1']);
    await s.key('Escape');
    await s.command('find');
    await s.see('Your lists', 'Ramen');
    await s.type('ramen');
    await s.key('Enter');
    await s.page.waitForURL(`${MAPS}/placelists/list/${RAMEN}?authuser=1`);
  }, { user: '1' });

  scene('14 two saves fail after closing: both messages can be seen', books, async (s) => {
    await open(s);
    s.google.usual = { ...calm, delay: 600, fault: 429, landed: false };
    await s.click('Ramen');
    await s.click('Parks');
    await s.key('Escape');
    await s.shut();
    await s.until('both failures on screen', async () => /save to Ramen/.test(await s.screen()) && /save to Parks/.test(await s.screen()));
    assert.deepEqual([await s.paints('save to Ramen'), await s.paints('save to Parks')], [true, true], 'painted');
    await s.shot('14-two-failures');
  });

  scene('14 saves of two places fail, before and after reopening: no message is behind the picker', books, async (s) => {
    await s.page.setViewportSize({ width: 600, height: 480 }); // so narrow that the messages lie over the picker
    const fail = { ...calm, fault: 429, landed: false } as const;
    await open(s);
    s.google.plans = [{ ...fail, delay: 4000 }];
    await s.click('Ramen');
    await s.see('Saving…');
    await s.key('Escape');
    await s.go('Old Mill Museum');
    await open(s, MILL.name);
    s.google.plans = [{ ...fail, delay: 60 }];
    await s.click('Parks');
    await s.key('Escape');
    await s.see("TOAST Couldn't save to Parks");
    await open(s, MILL.name);
    assert.doesNotMatch(await s.screen(), /save to Ramen/, 'the first save failed too early for this test');
    await s.see("Couldn't save to Ramen");
    await s.shot('14-reopened');
    assert.deepEqual([await s.paints("Couldn't save to Ramen"), await s.paints("Couldn't save to Parks")], [true, true], 'not covered');
  });

  scene('22 Undo does not leave from under the pointer', books, async (s) => {
    await open(s);
    await save(s, 'Ramen');
    await s.point('Undo');
    await s.page.waitForTimeout(6000);
    await s.see('(Undo)');
    await s.point('Parks');
    await s.until('Undo is gone', async () => !(await s.screen()).includes('(Undo)'), 1000);
    await s.truth(BOOKS.fid, 'Ramen');
  });

  scene('23 star, reopen while Google still gives old answers, and take the star away', books, async (s) => {
    const STARRED = 'Starred places (en-US)';
    s.google.usual = { ...s.google.usual, lag: 16_000 };
    await open(s);
    await save(s, STARRED);
    await s.shot('23-starred');
    await s.key('Escape');
    await s.shut();
    await open(s);
    await s.truth(BOOKS.fid, STARRED);
    await s.click(STARRED);
    await s.click('Remove');
    await s.see(`Removed from ${STARRED}`);
    await s.truth(BOOKS.fid);
  });

  scene('15 a place that was added elsewhere is not removed without asking', books, async (s) => {
    await open(s);
    await make(s, 'offline');
    await s.click('Parks');
    await s.see("Couldn't check your lists");
    s.google.put(RAMEN, BOOKS, true);
    await make(s, 'fine');
    await s.click('Try again');
    await s.truth(BOOKS.fid, 'Ramen');
    await s.click('Ramen');
    await s.see('Remove this place from Ramen?');
    assert.ok(s.google.has(RAMEN, BOOKS.fid));
  });

  scene('16 reload the page while Google still gives old answers: saving again changes nothing', books, async (s) => {
    s.google.usual = { ...s.google.usual, lag: 16_000 };
    await open(s);
    await save(s, 'Ramen');
    await s.page.reload();
    await open(s);
    await s.click('Ramen');
    await s.truth(BOOKS.fid, 'Ramen');
    assert.equal(s.google.log.filter((r) => r === 'createitem').length, 1, 'saves sent');
    await s.click('Ramen');
    await s.see('Remove this place from Ramen?');
  });

  scene('17 this account has signed out: nothing goes to the default account', `${MAPS}/u/1/${books.slice(MAPS.length + 1)}`, async (s) => {
    const other = new FakeGoogle({ lists: [trueList(3, 'FixtureOther', 'List of the default account', 1)] });
    s.answer = (url) => other.handle(url.replace('authuser=1', 'authuser=0'));
    await s.pressSave();
    await s.until('lists or a message', async () => /default account|Couldn't/.test(await s.screen()));
    if (/default account/.test(await s.screen())) await s.click('List of the default account');
    await s.until('a message, or a save', async () => /Couldn't/.test(await s.screen()) || other.history.length > 1);
    assert.equal(other.history.length, 1, 'changes to the default account');
  }, { user: '1' });

  scene('18 leaving during a save warns, and leaving after it does not', books, async (s) => {
    const warnings: string[] = [];
    s.page.on('dialog', (dialog) => { warnings.push(dialog.type()); void dialog.dismiss(); });
    const leave = () => s.page.evaluate(`setTimeout(() => location.assign('${MAPS}?left'))`);
    await open(s);
    s.google.plans = [{ ...calm, delay: 1500 }];
    await s.click('Ramen');
    await s.key('Escape');
    await s.shut();
    await leave();
    await s.until('a warning', async () => warnings.length > 0, 1200);
    assert.deepEqual(warnings, ['beforeunload']);
    await s.until('Google holds it', async () => s.google.has(RAMEN, BOOKS.fid));
    await s.page.waitForTimeout(1000);
    await leave();
    await s.page.waitForURL(`${MAPS}?left`, { timeout: 3000 });
    assert.equal(warnings.length, 1, 'warnings');
  });

  scene('19 the answer to "create" gets lost: trying again makes no second list', books, async (s) => {
    s.google.usual = { ...s.google.usual, lag: 16_000 };
    await open(s);
    await s.type('Tacos');
    await s.see('No list matches');
    await s.key('Enter');
    await s.see('[List name: Tacos|]');
    s.google.plans = [{ ...calm, delay: 60, fault: 'answer lost' }];
    await s.key('Enter');
    await s.until('a message, or the list', async () => /Couldn't|✓ Tacos/.test(await s.screen()));
    if ((await s.screen()).includes('[List name: Tacos')) await s.key('Enter');
    await s.page.waitForTimeout(1500);
    assert.equal(s.google.lists.filter(({ name }) => name === 'Tacos').length, 1, 'lists called Tacos');
  });

  for (const how of ['save', 'icon'] as const) {
    scene(`20 a dropped pin: the ${how === 'icon' ? 'toolbar icon' : 'shortcut for saving'} says why it cannot save`, mill, async (s) => {
      await s.go('Dropped pin');
      await s.command(how);
      await s.until('something on screen', () => s.screen());
      assert.match(await s.screen(), /\bpin/i);
      assert.doesNotMatch(await s.screen(), /\[Search your lists/);
    });
  }

  scene('21 Google never answers: that is not called offline', books, async (s) => {
    s.google.usual = { ...calm, fault: 'no answer' };
    await s.pressSave();
    await s.until('a message', async () => /Couldn't load your lists/.test(await s.screen()), 12_000);
    assert.doesNotMatch(await s.screen(), /offline/);
  });
});

// Alone, so that the other browsers do not slow it down.
scene('13 typing among 1,000 lists', books, async (s) => {
  await s.page.evaluate(`frames = []; new PerformanceObserver((l) => frames.push(...l.getEntries())).observe({ type: 'event', durationThreshold: 16 })`);
  await open(s);
  await s.see('1,006 lists');
  await s.shot('13-many');
  await s.page.keyboard.type('list number 99', { delay: 80 });
  await s.see('Trip list number 99 ');
  for (let i = 0; i < 14; i++) await s.page.keyboard.press('Backspace', { delay: 80 });
  await s.see('1,006 lists');
  await s.page.waitForTimeout(100);
  const slow = await s.page.evaluate<number[]>(`frames.filter((e) => /key|input/.test(e.name)).map((e) => e.duration)`);
  console.log(`1,006 lists, 28 keys: the slowest took ${Math.max(16, ...slow)} ms from the key to the painted screen`);
  assert.ok(Math.max(0, ...slow) <= 100, `slow keys: ${slow.join(', ')} ms`);
}, { lists: [...LISTS, ...Array.from({ length: 1000 }, (_, i) => trueList(3, `Fixture${i}`, `Trip list number ${i} `, -i, { others: i }))] });
