// Quick mode (before 08:30) and the empty first-run Home.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, seed, launch, newPage, shot, assertNoScroll, assertCopy, assertFits, box, client } from './lib.mjs';

describe('quick mode', () => {
  let srv, browser, page, ids;
  before(async () => {
    srv = await startServer({ now: '2026-12-02T07:15:00' });
    ids = await seed(srv.base);
    browser = await launch();
    page = await newPage(browser, srv.base);
  });
  after(async () => { await browser?.close(); await srv?.stop(); srv?.cleanup(); });

  it('Home shows usual method and grind, header height unchanged', async () => {
    assert.match(await page.locator('h1').innerText(), /Good morning/);
    assert.match(await page.locator('[data-card]', { hasText: 'Brazil Cerrado' }).innerText(), /Grind \d+/);
    const hq = (await box(page, '[data-header]')).height;
    await page.locator('[data-a=quick-toggle]').click();
    assert.equal((await box(page, '[data-header]')).height, hq);
    await page.locator('[data-a=quick-toggle]').click();
    await assertNoScroll(page, 'home-quick'); await assertCopy(page, 'home-quick'); await assertFits(page, 'home-quick');
    await shot(page, 'home-quick');
  });

  it('Used one takes a bag and Undo puts it back', async () => {
    const api = client(srv.base);
    await page.locator('[data-card]', { hasText: 'Brazil Cerrado' }).click();
    await page.waitForSelector('[data-view=quick-pick]');
    assert.equal(Math.round((await box(page, '[data-a=used-one]')).height), 112);
    await assertNoScroll(page, 'quick-pick'); await assertCopy(page, 'quick-pick');
    await shot(page, 'quick-pick');
    const n0 = (await api.get('/beans/' + ids['Brazil Cerrado'])).total_bags;
    await page.locator('[data-a=used-one]').click();
    await page.waitForSelector('#toast:not(.hidden)');
    assert.equal((await api.get('/beans/' + ids['Brazil Cerrado'])).total_bags, n0 - 1);
    await page.locator('#toast button', { hasText: 'Undo' }).click();
    await page.waitForTimeout(300);
    assert.equal((await api.get('/beans/' + ids['Brazil Cerrado'])).total_bags, n0);
    assert.equal(page.errors.length, 0, page.errors.join('\n'));
  });
});

describe('empty database', () => {
  let srv, browser, page;
  before(async () => { srv = await startServer({ now: '2026-12-02T10:00:00' }); browser = await launch(); page = await newPage(browser, srv.base); });
  after(async () => { await browser?.close(); await srv?.stop(); srv?.cleanup(); });

  it('shows a single Add your first beans tile', async () => {
    assert.equal(await page.locator('[data-card]').count(), 0);
    assert.match(await page.locator('[data-grid]').innerText(), /Add your first beans/);
    await assertNoScroll(page, 'empty-home'); await assertCopy(page, 'empty-home');
    await shot(page, 'empty-home');
  });
});
