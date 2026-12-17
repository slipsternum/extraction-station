// Every screen in normal mode against a real server. AI is not configured (no key).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, seed, launch, newPage, shot, assertNoScroll, assertCopy, assertFits, boxes, box, sameBoxes, client } from './lib.mjs';

let srv, browser, page, api, ids;
const T0 = '2026-12-01T10:00:00', T1 = '2026-12-16T10:00:00';

async function home() { await page.goto(srv.base + '/'); await page.waitForSelector('[data-header]'); }
async function openBean(name) { await page.locator('[data-card]', { hasText: name }).click(); await page.waitForSelector('[data-view=pick]'); }
async function check(name, { scroll = true } = {}) { if (scroll) await assertNoScroll(page, name); await assertCopy(page, name); await assertFits(page, name); await shot(page, name); }
async function close() { await page.locator('[data-a=close]').first().click(); await page.waitForSelector('[data-dialog]', { state: 'detached' }); }
const headerH = async () => (await box(page, '[data-header]')).height;
async function sizeOf(sel) { const b = await box(page, sel); return [Math.round(b.width), Math.round(b.height)]; }

describe('kiosk screens', () => {
  before(async () => {
    const s0 = await startServer({ now: T0 });
    ids = await seed(s0.base);
    await s0.stop();
    // Fifteen days later: backflush (7 d) and shower screen (14 d) are due, the rest are not.
    srv = await startServer({ now: T1, dataDir: s0.dir });
    api = client(srv.base);
    browser = await launch();
    page = await newPage(browser, srv.base, { media: true });
  });
  after(async () => { await browser?.close(); await srv?.stop(); srv?.cleanup(); });

  it('Home: 8 beans, 2 reminder tiles and the jar fit without scrolling', async () => {
    assert.equal(await page.locator('[data-card]').count(), 8);
    assert.equal(await page.locator('[data-rem]').count(), 2);
    assert.equal(await page.locator('[data-jar-tile]').count(), 1);
    const tiles = await boxes(page, '[data-grid] > *');
    const rows = {};
    tiles.forEach((t) => { (rows[Math.round(t.y)] ||= []).push(t.h); });
    for (const hs of Object.values(rows)) assert.ok(Math.max(...hs) - Math.min(...hs) < 1, 'card heights differ within a row: ' + hs);
    const all = tiles.map((t) => t.h);
    assert.ok(Math.max(...all) - Math.min(...all) < 1, 'card heights differ across rows: ' + all);
    for (const sel of ['[data-a=scan]', '[data-a=add]', '[data-a=dash]', '[data-a=prefs]']) assert.deepEqual(await sizeOf(sel), [80, 80], sel + ' is 80 px');
    assert.equal(page.errors.length, 0, page.errors.join('\n'));
    await check('home');
  });

  it('Reorder keeps the header height and shows codes on low beans', async () => {
    const h0 = await headerH();
    await page.locator('[data-a=reorder]').click();
    assert.equal(await headerH(), h0);
    const qr = page.locator('[data-card] img[alt="Reorder code"]').first();
    await qr.waitFor();
    await page.waitForFunction((el) => el.complete, await qr.elementHandle());
    assert.ok(await qr.evaluate((el) => el.naturalWidth) > 0, 'the QR code image loads');
    await check('home-reorder');
    await page.locator('[data-a=reorder]').click();
  });

  it('Press and hold arranges; header stays put; hidden beans screen', async () => {
    const h0 = await headerH();
    const c = await box(page, '[data-card]');
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    await page.mouse.down(); await page.waitForTimeout(650); await page.mouse.up();
    await page.waitForSelector('[data-a=arrange-done]');
    assert.equal(await headerH(), h0);
    await check('home-arrange');
    await page.waitForFunction(() => /1 hidden/.test(document.querySelector('[data-a=hidden]')?.innerText || ''));
    const hideId = await page.locator('[data-a=hide]').first().getAttribute('data-id');
    await page.locator('[data-a=hide]').first().click();
    await page.waitForFunction(() => /2 hidden/.test(document.querySelector('[data-a=hidden]')?.innerText || ''));
    await page.locator('[data-a=hidden]').click();
    await page.waitForSelector('[data-view=hidden]');
    assert.equal(await page.locator('[data-a=unhide]').count(), 2);
    await check('hidden');
    await page.locator(`[data-a=unhide][data-id="${hideId}"]`).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-a=unhide]').length === 1);
    await close();
    await page.locator('[data-a=arrange-done]').click();
  });

  it('Pick, espresso recipe, editor', async () => {
    await openBean('Ethiopia Guji');
    await check('pick');
    await page.locator('[data-a=method][data-m=esp]').click();
    await page.waitForSelector('[data-view=recipe-esp]');
    assert.equal((await sizeOf('[data-a=pull]'))[1], 112, 'Pull the shot is 112 px');
    assert.deepEqual(await sizeOf('[data-a=close]'), [80, 80]);
    await check('recipe-espresso');
    await page.locator('[data-a=rec-edit]').click();
    await page.waitForSelector('[data-view=editor-esp]');
    await check('editor-espresso');
    await page.locator('[data-a=rec-cancel]').click();
  });

  it('Log: steppers, ruler, tap to type, tags do not move anything, voice not configured, save takes a bag', async () => {
    await page.locator('[data-a=pull]').click();
    await page.waitForSelector('[data-view=log]');
    await assertNoScroll(page, 'log');
    await shot(page, 'log');
    assert.match(await page.locator('[data-mic]').innerText(), /Voice not configured/);
    assert.ok(await page.locator('[data-mic]').isDisabled());
    const watch = '[data-stepper], [data-a=save], [data-a=dialled], [data-a=tag], [data-mic]';
    const before = await boxes(page, watch);
    await page.locator('[data-a=tag][data-t=Sour]').click();
    sameBoxes(before, await boxes(page, watch), 'toggling a tag');
    // plus/minus
    const grind = page.locator('[data-stepper="log.grind"] [data-scrub]');
    const g0 = +(await grind.innerText());
    await page.locator('[data-stepper="log.grind"] [data-d="1"]').click();
    assert.equal(+(await grind.innerText()), g0 + 1);
    // ruler: drag 60 px left = +2 steps
    const gb = await grind.boundingBox();
    await page.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2); await page.mouse.down();
    await page.waitForSelector('[data-ruler]');
    await page.mouse.move(gb.x + gb.width / 2 - 60, gb.y + gb.height / 2, { steps: 8 }); await page.mouse.up();
    await page.waitForTimeout(250);
    assert.equal(+(await page.locator('[data-stepper="log.grind"] [data-scrub]').innerText()), g0 + 3);
    // tap to type
    await page.locator('[data-stepper="log.yield"] [data-scrub]').click();
    await page.locator('[data-edit]').fill('44'); await page.keyboard.press('Enter');
    assert.match(await page.locator('[data-stepper="log.yield"]').innerText(), /44/);
    await page.locator('[data-stepper="log.next"] [data-d="-1"]').click();
    const tint = await page.locator('[data-stepper="log.next"]').evaluate((e) => getComputedStyle(e).backgroundColor);
    assert.notEqual(tint, 'rgb(255, 255, 255)', 'Grind next time turns amber when it differs from Grind');
    sameBoxes(before, await boxes(page, watch), 'filling the fields');
    await page.locator('[data-a=dialled]').click();
    await check('log-filled');
    const bagsBefore = (await api.get('/beans/' + ids['Ethiopia Guji'])).total_bags;
    await page.locator('[data-a=save]').click();
    await page.waitForSelector('[data-dialog]', { state: 'detached' });
    assert.equal((await api.get('/beans/' + ids['Ethiopia Guji'])).total_bags, bagsBefore - 1);
  });

  it('Filter recipe with 5 steps, editor with step list', async () => {
    await openBean('Panama Geisha');
    await page.locator('[data-a=method][data-m=fil]').click();
    await page.waitForSelector('[data-view=recipe-fil]');
    assert.equal(await page.locator('[data-timeline] li').count(), 5);
    assert.equal(await page.locator('[data-planned]').count(), 1, 'planned grind banner');
    await check('recipe-filter');
    await page.locator('[data-a=rec-edit]').click();
    await page.waitForSelector('[data-view=editor-fil]');
    assert.equal(await page.locator('[data-a=st-sel]').count(), 5);
    await page.locator('[data-a=st-sel]').nth(1).click();
    await page.locator('[data-stepper="st.1.at"] [data-scrub]').click();
    await page.locator('[data-edit]').fill('0:50'); await page.keyboard.press('Enter');
    assert.match(await page.locator('[data-a=st-sel]').nth(1).innerText(), /0:50/);
    await check('editor-filter');
    await page.locator('[data-a=rec-save]').click();
    await page.waitForSelector('[data-view=recipe-fil]');
    const r = (await api.get('/beans/' + ids['Panama Geisha'])).recipes.fil;
    assert.equal(r.steps[1].at, 50);
    await close();
  });

  it('Move to freezer gives a code and section', async () => {
    await openBean('Sumatra');
    await page.locator('[data-a=freeze]').click();
    await page.waitForSelector('[data-view=freeze]');
    await check('freeze');
    const code = await page.locator('[data-fz-code]').innerText();
    const section = await page.locator('[data-fz-section]').innerText();
    await page.locator('[data-a=fz-save]').click();
    await page.waitForSelector('[data-view=done]');
    assert.equal(await page.locator('[data-write-code]').innerText(), code, 'preview code matches the saved code');
    assert.ok(section.endsWith(' ' + await page.locator('[data-section]').innerText()), 'preview section matches: ' + section);
    await close();
  });

  it('Odds and ends jar', async () => {
    await page.locator('[data-a=odds]').click();
    await page.waitForSelector('[data-view=odds]');
    await check('odds');
    await close();
  });

  it('Settings, grinder zero, stats, beans manager', async () => {
    await page.locator('[data-a=prefs]').click();
    await page.waitForSelector('[data-view=settings]');
    await check('settings', { scroll: false });
    await page.locator('[data-a=grinder]').click();
    await page.waitForSelector('[data-view=grinder]');
    await page.locator('[data-stepper="zero.z"] [data-d="1"]').click();
    await check('grinder');
    await page.locator('[data-a=back]').click();
    await page.locator('[data-a=close]').click();
    await page.locator('[data-a=dash]').click();
    await page.waitForSelector('[data-view=stats]');
    await check('stats', { scroll: false });
    await page.locator('[data-a=dash-tab][data-v=beans]').click();
    await page.waitForSelector('[data-view=beans-manager]');
    await check('beans-manager', { scroll: false });
    await close();
  });

  it('Add beans by hand with a photo (no AI)', async () => {
    await page.locator('[data-a=add]').first().click();
    await page.waitForSelector('[data-view=add-camera]');
    await page.waitForFunction(() => { const v = document.getElementById('cam'); return v && v.videoWidth > 0; }, null, { timeout: 10000 });
    await check('add-camera');
    await page.locator('[data-a=ab-shoot]').click();
    await page.waitForSelector('[data-view=add-confirm]');
    await page.locator('[data-field=name]').fill('Burundi Kayanza');
    await page.locator('[data-field=roaster]').fill('Nylon');
    await page.locator('[data-field=notes]').fill('Hibiscus, Cranberry');
    await check('add-confirm');
    await page.locator('[data-a=ab-save]').click();
    await page.waitForSelector('[data-view=done]');
    assert.match(await page.locator('[data-write-code]').innerText(), /^B\d+$/);
    const all = await api.get('/beans?filter=all');
    const nb = all.find((b) => b.name === 'Burundi Kayanza');
    assert.ok(nb && nb.image_url, 'new bean has a photo');
    await close();
  });

  it('Scan falls back to the code keypad', async () => {
    await page.locator('[data-a=scan]').click();
    await page.waitForSelector('[data-view=scan-keypad]');
    const code = (await api.get('/beans/' + ids['Kenya Nyeri'])).code;
    for (const d of code.slice(1)) await page.locator(`[data-a=kp][data-k="${d}"]`).click();
    await check('scan-keypad');
    await page.locator('[data-a=kp-open]').click();
    await page.waitForSelector('[data-view=pick]');
    assert.match(await page.locator('[data-view=pick] h2').innerText(), /Kenya Nyeri/);
    await close();
    assert.equal(page.errors.length, 0, page.errors.join('\n'));
  });
});
