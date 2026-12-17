// The app works from any base path: a tiny proxy maps /coffee-kiosk/* to the app's /* like Nginx does.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer, seed, launch, VIEW } from './lib.mjs';

const PREFIX = '/coffee-kiosk/';

function startProxy(target) {
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith(PREFIX)) { res.writeHead(404).end('not under the prefix'); return; }
    const url = new URL(target);
    const up = http.request({ host: url.hostname, port: url.port, path: '/' + req.url.slice(PREFIX.length), method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', () => res.writeHead(502).end());
    req.pipe(up);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

describe('served under a path prefix', () => {
  let srv, proxy, browser;
  before(async () => {
    srv = await startServer();
    await seed(srv.base);
    proxy = await startProxy(srv.base);
    browser = await launch();
  });
  after(async () => { await browser?.close(); proxy?.server.close(); await srv?.stop(); srv?.cleanup(); });

  it('loads Home, a bean, the CSS, icons, a photo and a QR with no failed requests', async () => {
    const ctx = await browser.newContext({ viewport: VIEW });
    const page = await ctx.newPage();
    const bad = [];
    page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
    page.on('requestfailed', (r) => bad.push(`failed ${r.url()}`));

    // A bean with a photo, uploaded through the proxy.
    const jpeg = await page.screenshot({ type: 'jpeg' });
    const form = new FormData();
    form.append('photo', new Blob([jpeg], { type: 'image/jpeg' }), 'bag.jpg');
    const up = await (await fetch(proxy.base + PREFIX + 'api/images', { method: 'POST', body: form })).json();
    assert.match(up.url, /^images\//, 'upload url is relative');
    const made = await fetch(proxy.base + PREFIX + 'api/beans', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Photo Bean', notes: ['Plum'], stock: { 18: 1 }, shop_url: 'https://shopee.sg/photo', image_token: up.token }) });
    assert.equal(made.status, 200);

    await page.goto(proxy.base + PREFIX);
    await page.waitForSelector('[data-header]');
    await page.waitForSelector('[data-card] img[src^="images/"]');
    await page.locator('[data-card]', { hasText: 'Ethiopia Guji' }).click();
    await page.waitForSelector('[data-view=pick]');
    await page.locator('[data-a=close]').first().click();
    await page.waitForSelector('[data-dialog]', { state: 'detached' });

    // Reorder mode shows the QR of a low bean.
    await page.locator('[data-a=reorder]').click();
    await page.waitForSelector('img[alt="Reorder code"]');
    await page.waitForFunction(() => [...document.images].every((i) => i.complete));
    await page.evaluate(() => document.fonts.ready);

    const loaded = await page.evaluate(() => ({
      css: [...document.styleSheets].some((s) => s.href && s.href.includes('/coffee-kiosk/static/dist/app.css')),
      imgs: [...document.images].every((i) => i.complete && i.naturalWidth > 0),
      icon: document.querySelector('link[rel=icon]').href,
      manifest: document.querySelector('link[rel=manifest]').href,
    }));
    assert.ok(loaded.css, 'stylesheet loaded under the prefix');
    assert.ok(loaded.imgs, 'all images decoded');
    for (const href of [loaded.icon, loaded.manifest]) assert.equal((await fetch(href)).status, 200, href);
    const man = await (await fetch(loaded.manifest)).json();
    assert.equal(man.start_url, './');
    assert.deepEqual(bad, []);
    await ctx.close();
  });
});
