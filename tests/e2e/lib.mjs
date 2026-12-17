// Shared helpers for the kiosk e2e suite: a real server on a throwaway data dir, demo seeding through the API,
// a Playwright browser at the iPad's landscape size, and layout assertions.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import assert from 'node:assert/strict';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SHOTS = join(ROOT, 'docs', 'screenshots');
export const VIEW = { width: 1180, height: 820 };

function loadPlaywright() {
  const tries = [import.meta.url, join(homedir(), 'tools', 'pw', 'package.json')];
  for (const from of tries) {
    try { return createRequire(from)('playwright'); } catch (_) { /* try the next location */ }
  }
  throw new Error('Playwright not found: expected the preinstalled copy in ~/tools/pw');
}
export const { chromium } = loadPlaywright();

function freePort() {
  return new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
}

/** Start `uv run kiosk` on a fresh data dir. `now` pins the clock (local ISO). */
export async function startServer({ now = '2026-12-01T10:00:00', dataDir = null, env = {} } = {}) {
  const port = await freePort();
  const dir = dataDir || mkdtempSync(join(tmpdir(), 'kiosk-e2e-'));
  const child = spawn('uv', ['run', '--quiet', 'kiosk'], {
    cwd: ROOT,
    env: { ...process.env, KIOSK_DATA_DIR: dir, KIOSK_PORT: String(port), KIOSK_HOST: '127.0.0.1', KIOSK_FAKE_NOW: now, KIOSK_TZ: 'Asia/Singapore', OPENAI_API_KEY: '', OPENAI_BASE_URL: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const t0 = Date.now();
  for (;;) {
    if (child.exitCode != null) throw new Error('kiosk server exited:\n' + log);
    try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch (_) { /* not up yet */ }
    if (Date.now() - t0 > 60000) { child.kill(); throw new Error('kiosk server did not start:\n' + log); }
    await new Promise((r) => setTimeout(r, 200));
  }
  const stop = () => new Promise((res) => { if (child.exitCode != null) return res(); child.once('exit', () => res()); child.kill('SIGTERM'); });
  return { base, dir, stop, log: () => log, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export function client(base) {
  const call = async (method, path, body) => {
    const r = await fetch(base + '/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
    return data;
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), patch: (p, b) => call('PATCH', p, b), put: (p, b) => call('PUT', p, b) };
}

// Demo data for tests only.
export const DEMO = [
  { name: 'Ethiopia Guji', roaster: 'Sample Roasters', origin: 'Guji, Ethiopia', process: 'Natural', roast_level: 'light', notes: ['Blueberry', 'Jasmine'], color: '#6B5B95', stock: { 18: 4, 15: 2 } },
  { name: 'Colombia Huila', roaster: 'Nylon', notes: ['Red apple', 'Panela'], color: '#C0533A', roast_level: 'medium', stock: { 18: 3, 15: 2 } },
  { name: 'Brazil Cerrado', roaster: 'Common Man', notes: ['Chocolate', 'Hazelnut'], color: '#7A4B2F', roast_level: 'medium-dark', stock: { 18: 8 } },
  { name: 'Kenya Nyeri', roaster: 'Nylon', notes: ['Blackcurrant', 'Grapefruit'], color: '#9E2B4A', roast_level: 'light', stock: { 18: 1, 15: 3 }, usual_method: 'fil', shop_url: 'https://shopee.sg/kenya-nyeri' },
  { name: 'Guatemala', roaster: 'Tiong Hoe', notes: ['Caramel', 'Plum'], color: '#C58B3B', stock: { 18: 2 }, shop_url: 'https://shopee.sg/guatemala' },
  { name: 'Panama Geisha', roaster: 'Sample Roasters', notes: ['Bergamot', 'Peach'], color: '#4E8C7A', stock: { 18: 2, 15: 1 } },
  { name: 'Honduras Marcala', roaster: 'Tiong Hoe', notes: ['Milk chocolate', 'Orange'], color: '#A0522D', stock: { 18: 1 } },
];
export const SHELF = { name: 'Sumatra', roaster: 'Common Man', notes: ['Cedar', 'Cocoa'], color: '#3F4A3C', kind: 'shelf', shelf_grams: 190 };

/** Seed 8 beans (7 frozen + 1 shelf), some brews, a dialling-in plan, an odds jar with leftovers and one hidden bean. */
export async function seed(base, { extraHidden = true } = {}) {
  const api = client(base);
  const ids = {};
  for (const b of DEMO) { const r = await api.post('/beans', { ...b, stock: Object.fromEntries(Object.entries(b.stock).map(([k, v]) => [String(k), v])) }); ids[b.name] = r.bean.id; }
  const shelf = await api.post('/beans', SHELF); ids[SHELF.name] = shelf.bean.id;
  if (extraHidden) { const h = await api.post('/beans', { name: 'Rwanda Huye', notes: ['Red grape', 'Black tea'], color: '#8C6A9E', stock: { 18: 1 } }); ids['Rwanda Huye'] = h.bean.id; await api.patch('/beans/' + h.bean.id, { hidden: true }); }
  // Brews: a dialled espresso, a planned grind change, a filter brew.
  const g = ids['Ethiopia Guji'];
  await api.post('/brews', { bean_id: g, method: 'esp', grind: 15, dose: 18, yield_g: 38, time_s: 29, tags: ['Balanced'], next_grind: 15, dialled: true, source: 'log' });
  await api.post('/brews', { bean_id: ids['Panama Geisha'], method: 'esp', grind: 15, dose: 18, yield_g: 40, time_s: 24, tags: ['Sour'], next_grind: 14, source: 'log' });
  await api.post('/brews', { bean_id: ids['Kenya Nyeri'], method: 'fil', source: 'quick' });
  // Panama filter: dialling in with a plan and a 5-step recipe.
  await api.put(`/beans/${ids['Panama Geisha']}/recipes/fil`, { grind: 57, dose: 15, yield_g: 250, time_s: 165, temp_c: 96, pour_mode: 'total', steps: [
    { at: 0, total: 50, valve: 'close', label: 'Bloom' }, { at: 45, total: 140, valve: null, label: 'Pour' }, { at: 75, total: 250, valve: null, label: 'Pour' }, { at: 105, total: null, valve: 'open', label: 'Drain' }, { at: 165, total: null, valve: null, label: 'Done' }] });
  await api.post('/brews', { bean_id: ids['Panama Geisha'], method: 'fil', grind: 57, dose: 15, yield_g: 250, time_s: 170, tags: ['Bitter'], next_grind: 59, source: 'log' });
  // Odds jar.
  await api.post('/jar/items', { bean_id: ids['Brazil Cerrado'], grams: 22 });
  await api.post('/jar/items', { bean_id: ids['Colombia Huila'], grams: 17 });
  await api.post('/jar/items', { bean_id: ids['Kenya Nyeri'], grams: 14 });
  return ids;
}

export async function newPage(browser, base, { media = false } = {}) {
  const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2, hasTouch: true, permissions: media ? ['camera', 'microphone'] : [] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + '/');
  await page.waitForSelector('[data-header]');
  page.errors = errors;
  return page;
}

export function launch() {
  return chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
}

export async function shot(page, name) {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForSelector('#toast.hidden', { state: 'attached', timeout: 7000 }).catch(() => {});
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(SHOTS, name + '.png') });
}

/** Nothing scrolls: the page fits, and every open dialog's content fits the viewport. */
export async function assertNoScroll(page, label) {
  const m = await page.evaluate(() => {
    const se = document.scrollingElement;
    const dialogs = [...document.querySelectorAll('[data-dialog]')].map((d) => ({ sh: d.scrollHeight, ch: d.clientHeight }));
    return { sh: se.scrollHeight, ih: innerHeight, dialogs };
  });
  assert.ok(m.sh <= m.ih, `${label}: page scrollHeight ${m.sh} > ${m.ih}`);
  for (const d of m.dialogs) assert.ok(d.sh <= m.ih && d.sh <= d.ch, `${label}: dialog content ${d.sh} > viewport ${m.ih}`);
}

/** Header titles and subtitles marked data-fit show in full (no ellipsis). */
export async function assertFits(page, label) {
  const cut = await page.locator('[data-fit]').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent.trim()));
  assert.deepEqual(cut, [], `${label}: truncated text`);
}

/** Copy rules: no dot-joined status text, no emoji, icons are lucide or the two method icons. */
export async function assertCopy(page, label) {
  const r = await page.evaluate(() => ({ text: document.body.innerText, stray: [...document.querySelectorAll('i[data-lucide]')].length }));
  assert.ok(!r.text.includes(' · '), `${label}: found " · " in the text`);
  assert.ok(!/\p{Extended_Pictographic}/u.test(r.text), `${label}: found an emoji`);
  assert.equal(r.stray, 0, `${label}: ${r.stray} icons were not replaced by lucide`);
}

/** Bounding boxes keyed by selector index, for before/after comparisons. */
export async function snapshotBoxes(page, sel) { return boxes(page, sel); }
export function sameBoxes(a, b, label) {
  assert.equal(a.length, b.length, `${label}: element count changed`);
  a.forEach((x, i) => { const y = b[i]; assert.ok(Math.abs(x.x - y.x) < 1 && Math.abs(x.y - y.y) < 1 && Math.abs(x.w - y.w) < 1 && Math.abs(x.h - y.h) < 1, `${label}: element ${i} moved ${JSON.stringify(x)} -> ${JSON.stringify(y)}`); });
}

export const box = (page, sel) => page.locator(sel).first().boundingBox();
export async function boxes(page, sel) { return page.locator(sel).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })); }
export const tap = (page, sel) => page.locator(sel).first().click();
