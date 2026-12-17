/* Coffee stash kiosk. Ported from design/mockup.html onto the API in docs/KIOSK-SPEC.md. */
(() => {
'use strict';

// ---------- API ----------
async function api(method, path, body) {
  const opt = { method, headers: {} };
  if (body instanceof FormData) opt.body = body;
  else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const r = await fetch('api' + path, opt);
  let data = null;
  try { data = await r.json(); } catch (_) { data = null; }
  if (!r.ok) { const e = new Error((data && data.detail) || ('Request failed (' + r.status + ')')); e.status = r.status; throw e; }
  return data;
}
const GET = (p) => api('GET', p), POST = (p, b) => api('POST', p, b === undefined ? {} : b), PATCH = (p, b) => api('PATCH', p, b), PUT = (p, b) => api('PUT', p, b), DEL = (p) => api('DELETE', p);

let D = null;
let H = { ai: { configured: false, stt: false, llm: false } };
async function refresh() { D = await GET('/state'); }
async function refreshHealth() { try { H = await GET('/health'); } catch (_) { /* keep defaults */ } }

// ---------- UI state ----------
const S = {
  view: 'home', quick: null, arrange: false, reorder: false, justLong: false,
  bean: null, method: null, log: null, heard: '', filled: [], draft: null, stepSel: 0, editing: null,
  rec: null, recFor: null, fz: null, add: null, ab: null, sc: null, done: null, qr: null,
  cfg: null, rems: null, stats: null, all: null, dashTab: 'stats', beanFilter: 'all', from: null, zeroDraft: 0,
  busy: false, camErr: null,
};
const voiceOK = () => !!(H.ai && H.ai.stt && H.ai.llm);
const visionOK = () => !!(H.ai && H.ai.llm);

// ---------- helpers ----------
const app = document.getElementById('app');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n, c = 'w-5 h-5') => `<i data-lucide="${n}" class="${c}"></i>`;
const fmt2 = (s) => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const fmt = (s) => s >= 60 ? fmt2(s) : s + ' s';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso) => { if (!iso) return ''; const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return String(iso); return (+m[3]) + ' ' + MONTHS[+m[2] - 1] + (String(new Date().getFullYear()) === m[1] ? '' : ' ' + m[1]); };
const hm = (s) => { const m = String(s || '08:30').match(/^(\d{1,2}):(\d{2})/); return m ? (+m[1]) * 60 + (+m[2]) : 510; };
const hmStr = (min) => String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
const SIZE = () => (D && D.settings && D.settings.bag_sizes) || { esp: 18, fil: 15 };
const isShelf = (b) => b.kind === 'shelf';
const beans = () => (D ? D.beans : []);
const visBeans = () => beans().filter((b) => !b.hidden);
const findBean = (id) => beans().find((b) => String(b.id) === String(id)) || (S.all || []).find((b) => String(b.id) === String(id));
const quickOn = () => S.quick == null ? !!(D && D.quick_mode) : S.quick;
const cutoff = () => (D && D.settings && D.settings.quick_until) || '08:30';
const bagsN = (n) => `${n} ${n === 1 ? 'bag' : 'bags'}`;
const cap1 = (t) => String(t || '').replace(/^./, (c) => c.toUpperCase());
const mName = (m) => m === 'esp' ? 'Espresso' : 'Filter';

function mIcon(m, cls = 'w-6 h-6') {
  const a = `class="${cls} shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  return m === 'esp'
    ? `<svg ${a}><path d="M4 10h12v3a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 11h1.5a2 2 0 0 1 0 4H15.5"/><path d="M3 21h15"/><path d="M8 3.5c-.6.9.6 1.6 0 2.5M12 3.5c-.6.9.6 1.6 0 2.5"/></svg>`
    : `<svg ${a}><path d="M3 5h15l-5 8.5H8z"/><path d="M18 6.5h1.6a1.6 1.6 0 0 1 0 3.2H16.6"/><path d="M8.5 13.5v2h4v-2"/><path d="M4.5 18.5h12"/><path d="M10.5 19.5v1.5"/></svg>`;
}

const NOTE_TONE = [[/choc|cocoa|cedar/i, '#EDE0D4', '#5C3A21'], [/caramel|panela|honey|hazel|nut/i, '#F6E7C8', '#7A5414'], [/berry|grape|currant|plum/i, '#F3D9E3', '#8A1F4A'], [/peach|apricot|stone|apple/i, '#FBE2D0', '#9A4A12'], [/jasmine|floral|bergamot|rose/i, '#EDE4F6', '#5B3C88'], [/lemon|orange|grapefruit|citrus/i, '#FBF1C7', '#7A6200'], [/tea/i, '#E3EBD9', '#3F5A28']];
const noteTone = (n) => { const t = NOTE_TONE.find((x) => x[0].test(n)); return t ? [t[1], t[2]] : ['#F0EEEC', '#57534E']; };
const chips = (ns, sz = 'text-lg') => (ns || []).map((n) => { const [bg, fg] = noteTone(n); return `<span class="rounded-full px-3 py-1 ${sz} font-medium whitespace-nowrap" style="background:${bg};color:${fg}">${esc(n)}</span>`; }).join('');

const bag = (b, size = 'w-full') => `
<svg viewBox="0 0 120 150" class="${size}" aria-hidden="true">
  <path d="M22 14 h76 l8 120 q0 8 -8 8 h-76 q-8 0 -8 -8 z" fill="#EDE4DA"/>
  <path d="M22 14 h76 l2 22 h-80 z" fill="#E2D6C8"/>
  <rect x="26" y="22" width="68" height="4" rx="2" fill="#CDBDAA"/>
  <rect x="30" y="52" width="60" height="62" rx="8" fill="${esc(b.color || '#8B5A3C')}"/>
  <circle cx="60" cy="74" r="10" fill="#fff" opacity=".9"/>
  <path d="M60 66 q-4 8 0 16 q4 -8 0 -16" fill="${esc(b.color || '#8B5A3C')}"/>
  <rect x="40" y="92" width="40" height="5" rx="2.5" fill="#fff" opacity=".85"/>
  <rect x="46" y="101" width="28" height="4" rx="2" fill="#fff" opacity=".55"/>
</svg>`;
// The bean's photo when it has one, else the drawn bag in its colour.
const art = (b, size = 'w-full') => b && b.image_url
  ? `<img src="${esc(b.image_url)}" alt="" draggable="false" class="${size} object-contain aspect-[4/5] rounded-2xl">`
  : bag(b || {}, size);

const btn = 'inline-flex items-center justify-center gap-2 font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brew-500 focus-visible:ring-offset-2 disabled:opacity-40';
const pB = btn + ' bg-brew-600 text-white hover:bg-brew-700 px-8 font-semibold rounded-3xl';
const primary = pB + ' h-28 text-3xl';
const oB = btn + ' border border-stone-200 bg-white hover:bg-stone-100 px-6 rounded-3xl';
const ghostIcon = btn + ' h-20 w-20 rounded-3xl border border-stone-200 bg-white hover:bg-stone-100';
const stepBtn = btn + ' h-16 w-16 shrink-0 rounded-2xl border border-stone-200 bg-stone-50 hover:bg-stone-100 active:bg-brew-100 text-stone-700';
const TWO = 'grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-10';

// ---------- toast ----------
const toastEl = document.getElementById('toast');
function toast(msg) { toastEl.textContent = msg; toastEl.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => toastEl.classList.add('hidden'), 2600); }
function undoToast(msg, fn) {
  toastEl.innerHTML = ''; toastEl.append(msg + '  ');
  const u = document.createElement('button'); u.textContent = 'Undo'; u.className = 'ml-3 font-semibold text-brew-200 underline';
  u.onclick = async () => { toastEl.classList.add('hidden'); await fn(); render(); };
  toastEl.append(u); toastEl.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => toastEl.classList.add('hidden'), 6000);
}

// ---------- bags and stock ----------
const stockOf = (b, g) => { const s = b.stock || {}; return s[String(g)]; };
function bagFor(b, m) {
  if (!b || isShelf(b) || b.odds) return null;
  const want = b.recipes[m].dose;
  const L = Object.entries(b.stock || {}).filter(([, n]) => n > 0).map(([g, n]) => [+g, n]);
  if (!L.length) return null;
  const hit = L.find(([g]) => g === want);
  if (hit) return { g: hit[0], n: hit[1], swap: false };
  const [g, n] = L.sort((x, y) => Math.abs(x[0] - want) - Math.abs(y[0] - want))[0];
  return { g, n, swap: true };
}
function takeBox(b, m) {
  const t = bagFor(b, m); if (!t) return '';
  return `<div class="rounded-3xl border px-6 py-3 flex items-center gap-4 ${t.swap ? 'border-amber-300 bg-amber-50' : 'border-stone-200 bg-white'}" data-take>
    <span class="${t.swap ? 'text-amber-700' : 'text-brew-600'}">${icon('snowflake', 'w-8 h-8')}</span>
    <div class="flex-1 min-w-0"><div class="text-2xl font-semibold">Take ${t.g === 18 || t.g === 8 || t.g === 11 ? 'an' : 'a'} ${t.g} g bag</div>${t.swap ? `<div class="text-lg text-amber-800">No ${b.recipes[m].dose} g bags left</div>` : ''}</div>
    <span class="rounded-full bg-stone-100 px-4 py-1.5 text-lg tabular-nums">${t.n} left</span></div>`;
}
function stockTiles(b) {
  if (isShelf(b)) return `<div class="mt-5 rounded-3xl bg-white border border-stone-200 px-6 py-4 text-left w-full"><div class="text-lg text-stone-500 flex items-center gap-2">${icon('package', 'w-5 h-5')}On the shelf</div><div class="text-4xl font-semibold tabular-nums mt-1">${b.shelf_grams || 0} g</div></div>`;
  const sz = SIZE();
  const tile = (m) => {
    const n = stockOf(b, sz[m]); const out = b.size_out === m;
    return `<div class="rounded-3xl border px-5 py-4 text-left ${out ? 'border-amber-300 bg-amber-50' : 'border-stone-200 bg-white'}">
    <div class="text-lg flex items-center gap-2 ${out ? 'text-amber-800' : 'text-stone-500'}">${mIcon(m, 'w-6 h-6')}${mName(m)}</div>
    <div class="flex items-baseline gap-2 mt-1"><span class="text-4xl font-semibold tabular-nums">${n == null ? 0 : n}</span><span class="text-lg text-stone-500">× ${sz[m]} g</span></div>
    <div class="h-6 text-base text-amber-800">${out ? 'Run out' : ''}</div></div>`;
  };
  return `<div class="mt-5 grid grid-cols-3 gap-3 w-full">${tile('esp')}${tile('fil')}
    <div class="rounded-3xl border border-stone-200 bg-white px-5 py-4 text-left"><div class="text-lg text-stone-500 flex items-center gap-2">${icon('snowflake', 'w-5 h-5')}Freezer</div><div class="text-4xl font-semibold mt-1">${esc(b.section || '–')}</div><div class="h-6 text-base text-stone-500">Code ${esc(b.code)}</div></div></div>`;
}
function planned(r) {
  return r && r.prev_grind != null ? `<div class="rounded-3xl bg-amber-50 border border-amber-200 px-6 py-3 text-xl text-amber-900 flex items-center gap-3" data-planned>${icon('arrow-right-left', 'w-7 h-7 shrink-0')}<span><b>Grind ${r.grind}</b> today (was ${r.prev_grind}). ${esc(r.plan_reason || '')}</span></div>` : '';
}

// ---------- number controls ----------
function getVal(o, k) {
  if (o === 'log') return +S.log[k];
  if (o === 'add') return S.add.g;
  if (o === 'fz') return S.fz[k];
  if (o === 'ab') return S.ab[k];
  if (o === 'zero') return S.zeroDraft;
  if (o === 'rec') return +S.draft[k];
  if (o === 'cfg') return k === 'quick_until' ? hm(S.cfg.quick_until) : +S.cfg[k];
  if (o === 'rem') return +S.rems[+k].every_days;
  if (o === 'st') { const [i, f] = k.split('.'); return +S.draft.steps[i][f]; }
  return 0;
}
function setVal(o, k, v) {
  if (o === 'log') { v = Math.max(0, v); const prev = +S.log[k]; S.log[k] = v; if (k === 'grind' && +S.log.next === prev) S.log.next = v; S.filled = S.filled.filter((x) => x !== k); }
  if (o === 'add') S.add.g = Math.max(1, v);
  if (o === 'fz') S.fz[k] = Math.max(0, v);
  if (o === 'ab') S.ab[k] = Math.max(0, v);
  if (o === 'zero') S.zeroDraft = Math.max(-20, Math.min(40, v));
  if (o === 'cfg') {
    if (k === 'quick_until') S.cfg.quick_until = hmStr(Math.max(0, Math.min(23 * 60 + 45, v)));
    else S.cfg[k] = Math.max(k === 'low_at' ? 0 : 1, v);
    saveCfg({ [k]: S.cfg[k] });
  }
  if (o === 'rem') { const r = S.rems[+k]; r.every_days = Math.max(1, v); saveRem(r); }
  if (o === 'rec') {
    v = Math.max(0, v); S.draft[k] = v;
    if (k === 'yield' && S.draft.steps && S.draft.steps.length) { const st = S.draft.steps.filter((x) => x.total != null); if (st.length) { st[st.length - 1].total = v; fixSteps(); } }
  }
  if (o === 'st' && k.endsWith('.add')) { const x = S.draft.steps[k.split('.')[0]]; x.add = Math.max(0, v); let t = 0; S.draft.steps.forEach((y) => { if (y.total != null) { t += y.add; y.total = t; } }); fixSteps(); return; }
  if (o === 'st') { const [i, f] = k.split('.'); const x = S.draft.steps[i]; x[f] = Math.max(0, v); if (f === 'at') { S.draft.steps.sort((p, q) => p.at - q.at); S.stepSel = S.draft.steps.indexOf(x); } fixSteps(); }
}
function fixSteps() { const d = S.draft; let prev = 0; d.steps.forEach((x) => { if (x.total != null) { x.add = x.total - prev; prev = x.total; } else delete x.add; }); if (prev) d.yield = prev; }
const timeKey = (o, k) => k.endsWith('.at') || k === 'quick_until';
function fmtVal(o, k, v) {
  if (timeKey(o, k)) return fmt2(Math.max(0, v));
  if (k === 'time') return (S.method === 'fil' || v >= 60) ? fmt2(v) : String(v);
  return String(v);
}
const isEd = (o, k) => S.editing && S.editing.o === o && S.editing.k === k;
const numEl = (o, k, step, show, label, cls) => isEd(o, k)
  ? `<input data-edit data-o="${o}" data-k="${k}" inputmode="decimal" class="${cls} w-full min-w-0 bg-brew-50 rounded-2xl text-center focus:outline-none ring-2 ring-brew-500" value="${esc(fmtVal(o, k, getVal(o, k)))}" aria-label="${esc(label)}">`
  : `<span class="${cls} flex-1 self-stretch flex items-center justify-center cursor-ew-resize select-none whitespace-nowrap" style="touch-action:none" data-scrub data-o="${o}" data-k="${k}" data-step="${step}" aria-label="${esc(label)}: tap to type, drag to change">${show}</span>`;
function stepper(obj, k, label, val, unit, step, extra = '') {
  const show = typeof val === 'string' ? val : val + (unit ? ` <span class="text-2xl text-stone-400 font-medium ml-1">${unit}</span>` : '');
  return `<div class="relative rounded-3xl border p-4 ${obj === 'log' && S.filled.includes(k) ? 'ring-2 ring-brew-500' : ''} ${extra || 'bg-white border-stone-200'}" data-stepper="${obj}.${k}">
    <div class="text-lg text-stone-500 text-center truncate">${label}</div>
    <div class="flex items-center justify-between gap-2 mt-1">
      <button class="${stepBtn}" data-a="step" data-o="${obj}" data-k="${k}" data-d="${-step}" aria-label="Less ${esc(label)}">${icon('minus', 'w-8 h-8')}</button>
      ${numEl(obj, k, step, show, label, 'text-5xl font-semibold tabular-nums h-16')}
      <button class="${stepBtn}" data-a="step" data-o="${obj}" data-k="${k}" data-d="${step}" aria-label="More ${esc(label)}">${icon('plus', 'w-8 h-8')}</button>
    </div></div>`;
}
function mini(o, k, val, unit, step, label) {
  return `<div class="relative flex items-center gap-2 shrink-0">
    <button class="${btn} h-14 w-14 rounded-2xl border border-stone-200 bg-stone-50 hover:bg-stone-100" data-a="step" data-o="${o}" data-k="${k}" data-d="${-step}" aria-label="Less ${esc(label)}">${icon('minus', 'w-6 h-6')}</button>
    <div class="w-28 flex">${numEl(o, k, step, `${val}${unit ? ` <span class="text-lg text-stone-400 font-medium ml-1">${unit}</span>` : ''}`, label, 'text-3xl font-semibold tabular-nums h-14')}</div>
    <button class="${btn} h-14 w-14 rounded-2xl border border-stone-200 bg-stone-50 hover:bg-stone-100" data-a="step" data-o="${o}" data-k="${k}" data-d="${step}" aria-label="More ${esc(label)}">${icon('plus', 'w-6 h-6')}</button>
  </div>`;
}
function seg(a, opts, cur) {
  return `<div class="grid gap-2" style="grid-template-columns:repeat(${opts.length},minmax(0,1fr))">${opts.map(([v, l]) => `<button class="${btn} h-16 rounded-2xl border text-xl ${cur === v ? 'border-brew-600 bg-brew-600 text-white' : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-100'}" data-a="${a}" data-v="${v}" aria-pressed="${cur === v}">${l}</button>`).join('')}</div>`;
}

// ---------- shells ----------
function shell(inner, back = true) {
  return `<div class="fixed inset-0 z-10 bg-stone-50 overflow-y-auto" role="dialog" aria-modal="true" data-dialog>
    <div class="min-h-full max-w-6xl mx-auto px-8 py-4 flex flex-col">
      <div class="flex justify-between h-20 shrink-0">
        ${back ? `<button class="${ghostIcon}" data-a="back" aria-label="Back">${icon('arrow-left', 'w-9 h-9')}</button>` : '<span></span>'}
        <button class="${ghostIcon}" data-a="close" aria-label="Close">${icon('x', 'w-9 h-9')}</button>
      </div>
      <div class="flex-1 flex flex-col justify-center py-2">${inner}</div>
    </div></div>`;
}
const page = (inner) => `<div class="fixed inset-0 z-10 bg-stone-50 overflow-y-auto" role="dialog" aria-modal="true" data-dialog><div class="max-w-6xl mx-auto px-8 py-4">${inner}</div></div>`;

// ---------- Home ----------
function card(b) {
  const m = b.usual_method || 'esp', r = b.recipes[m], low = b.low, dim = S.reorder && !low, quick = quickOn();
  let pill = '';
  if (!S.reorder && !S.arrange) {
    if (b.empty && !isShelf(b)) pill = `<span class="rounded-full px-3 py-1 text-base font-medium bg-red-100 text-red-700 flex items-center gap-1.5">${b.keep_empty ? icon('pin', 'w-4 h-4') + 'Empty, kept' : 'Empty'}</span>`;
    else { const dial = ['esp', 'fil'].filter((x) => !b.recipes[x].dialled); if (dial.length) pill = `<span class="rounded-full pl-3 pr-2 py-1 text-base font-medium bg-amber-100 text-amber-800 flex items-center gap-1.5 whitespace-nowrap">Dialling in${dial.map((x) => mIcon(x, 'w-5 h-5')).join('')}</span>`; }
  }
  let line;
  if (S.reorder && low) line = `<span class="text-lg text-red-700 flex items-center gap-2">${icon('scan-qr-code', 'w-5 h-5')}${b.shop_url ? 'Tap for the code' : 'No link'}</span>`;
  else if (S.arrange) line = `<span class="text-lg text-stone-500 flex items-center gap-2">${icon('grip', 'w-5 h-5')}Drag to move</span>`;
  else if (quick) line = `<span class="text-xl text-brew-700 font-medium flex items-center gap-2">${mIcon(m, 'w-6 h-6')}Grind ${r.grind}</span>`;
  else line = (b.notes || []).map((n) => { const [bg, fg] = noteTone(n); return `<span class="min-w-0 truncate rounded-full px-2.5 py-0.5 text-sm font-medium" style="background:${bg};color:${fg}">${esc(n)}</span>`; }).join('');
  const visual = S.reorder && low
    ? (b.shop_url ? `<img src="api/beans/${b.id}/qr.svg" alt="Reorder code" class="h-28 mx-auto bg-white">` : `<div class="h-28 flex flex-col items-center justify-center text-stone-400">${icon('link-2-off', 'w-12 h-12')}</div>`)
    : `<div class="h-28 flex justify-center">${art(b, 'h-28')}</div>`;
  return `<div class="bag relative rounded-3xl bg-white border p-4 text-left cursor-pointer select-none ${S.reorder && low ? 'border-red-300 ring-2 ring-red-200' : 'border-stone-200 hover:border-brew-200 hover:shadow-sm'} ${dim ? 'opacity-30 grayscale pointer-events-none' : ''}" style="touch-action:${S.arrange ? 'none' : 'manipulation'}" role="button" tabindex="0" data-a="${S.reorder ? (low ? 'qr' : 'noop') : 'open'}" data-card data-flip="${b.id}" data-id="${b.id}">
      ${S.arrange ? `<button class="${btn} absolute -top-3 -right-3 z-10 h-14 w-14 rounded-full bg-stone-900 text-white shadow-lg" data-a="hide" data-id="${b.id}" aria-label="Hide ${esc(b.name)}">${icon('eye-off', 'w-7 h-7')}</button>` : ''}
      <div class="inner ${S.arrange ? 'wiggle' : ''}">
      <div class="relative">
        ${visual}
        ${pill ? `<span class="absolute bottom-0 left-0">${pill}</span>` : ''}
        ${S.reorder ? '' : `<span class="absolute top-0 right-0 flex items-center gap-1.5">${b.size_out ? `<span class="h-10 w-10 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center" data-size-out aria-label="No ${mName(b.size_out).toLowerCase()} bags left">${icon('triangle-alert', 'w-5 h-5')}</span>` : ''}<span class="rounded-full text-lg font-semibold px-4 h-10 flex items-center ${low ? 'bg-red-100 text-red-700' : 'bg-brew-50 text-brew-700'}" data-count>${isShelf(b) ? 'Fresh' : b.total_bags}</span></span>`}
      </div>
      <div class="mt-2 text-2xl font-semibold truncate">${esc(b.name)}</div>
      <div class="h-8 mt-1 flex items-center gap-1.5 overflow-hidden">${line}</div>
      </div>
    </div>`;
}
function remTile(r) {
  const over = -(r.due_in || 0);
  return `<div class="rounded-3xl border border-amber-300 bg-amber-50 p-4 flex flex-col${S.reorder || S.arrange ? ' opacity-30 grayscale pointer-events-none' : ''}" data-flip="rem-${r.id}" data-rem="${r.id}">
    <div class="flex-1 flex items-center gap-3 text-amber-700 min-h-0">${icon(r.icon || 'bell', 'w-12 h-12 shrink-0')}<div class="min-w-0"><div class="text-xl font-semibold text-stone-900 leading-tight line-clamp-2">${esc(r.name)}</div><div class="text-lg text-amber-800">${over <= 0 ? 'Due today' : `Due ${over} ${over === 1 ? 'day' : 'days'} ago`}</div></div></div>
    <div class="grid grid-cols-2 gap-2 mt-3">
      <button class="${pB} h-14 text-lg px-3" data-a="rem-done" data-id="${r.id}">${icon('check', 'w-5 h-5')}Done</button>
      <button class="${oB} h-14 text-lg px-3" data-a="rem-later" data-id="${r.id}">Tomorrow</button>
    </div>
  </div>`;
}
function jar(h = 'h-80', items) {
  items = items || (D && D.jar ? D.jar.items : []) || [];
  const H0 = 200, top = 30, total = Math.max(items.reduce((a, x) => a + x.grams, 0), 1), cap = (D && D.jar && D.jar.capacity_g) || 150;
  let y = top + H0, out = '';
  const usable = H0 * Math.min(1, total / cap);
  [...items].reverse().forEach((x, i) => {
    const lh = usable * x.grams / total; y -= lh;
    out += `<path d="M20 ${y} h120 v${lh} h-120 z" fill="${esc(x.color || '#A8A29E')}" opacity="${0.55 + 0.4 * (i % 2)}"/>`;
    for (let k = 0; k < Math.max(2, Math.round(x.grams / 4)); k++) { const cx = 28 + ((k * 37 + i * 19) % 104), cy = y + 4 + ((k * 13) % Math.max(lh - 8, 1)); out += `<ellipse cx="${cx}" cy="${cy}" rx="4" ry="2.6" fill="#fff" opacity=".18" transform="rotate(${(k * 47) % 180} ${cx} ${cy})"/>`; }
  });
  const id = 'jc' + Math.random().toString(36).slice(2, 7);
  return `<svg viewBox="0 0 160 250" class="${h}" aria-hidden="true">
    <defs><clipPath id="${id}"><path d="M20 30 h120 v190 q0 10 -10 10 h-100 q-10 0 -10 -10 z"/></clipPath></defs>
    <g clip-path="url(#${id})"><rect x="20" y="30" width="120" height="200" fill="#F5F5F4"/>${out}</g>
    <path d="M20 30 h120 v190 q0 10 -10 10 h-100 q-10 0 -10 -10 z" fill="none" stroke="#D6D3D1" stroke-width="3"/>
    <rect x="14" y="14" width="132" height="18" rx="6" fill="#D6D3D1"/>
  </svg>`;
}
function jarTile() {
  const J = D.jar, off = S.reorder || S.arrange ? ' opacity-30 grayscale pointer-events-none' : '';
  const warn = J && J.warn;
  return `<button class="rounded-3xl border-2 border-dashed border-stone-300 p-[15px] text-left hover:bg-stone-100 flex flex-col${off}" data-a="odds" data-flip="odds" data-jar-tile>
      <span class="relative h-28 w-full flex items-center justify-center">${jar('h-28')}${warn ? `<span class="absolute top-0 right-0 h-10 w-10 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center" aria-label="Use soon">${icon('clock-alert', 'w-6 h-6')}</span>` : ''}</span>
      <span class="mt-2 h-8 flex items-baseline gap-2 min-w-0"><span class="text-2xl font-semibold text-stone-600 truncate">Odds and ends</span>${J ? `<span class="text-lg text-stone-400 shrink-0">Jar ${J.number}</span>` : ''}</span>
      <span class="h-8 mt-1 flex items-center gap-2">${J ? `<span class="rounded-full px-3 py-0.5 text-base font-medium bg-stone-100 text-stone-600">${J.grams} g</span><span class="rounded-full px-3 py-0.5 text-base font-medium flex items-center gap-1.5 ${warn ? 'bg-amber-100 text-amber-800' : 'bg-stone-100 text-stone-600'}">${icon('calendar', 'w-4 h-4')}${fmtDate(J.use_by)}</span>` : `<span class="rounded-full px-3 py-0.5 text-base font-medium bg-stone-100 text-stone-600">Empty</span>`}</span>
    </button>`;
}
function home() {
  const vis = visBeans(), hid = S.hiddenN || 0, low = D.low_count || 0, quick = quickOn();
  const off = S.reorder || S.arrange ? ' opacity-30 pointer-events-none' : '';
  const pill = (on, a, ic, title, sub, tone, dis) => `<button class="${btn} h-20 w-56 px-5 rounded-3xl border text-xl ${on ? tone : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'}${dis ? off : ''}" data-a="${a}" aria-pressed="${on}" ${dis && (S.reorder || S.arrange) ? 'disabled' : ''}>${icon(ic, 'w-8 h-8')}<span class="text-left leading-tight whitespace-nowrap">${title}<span class="block text-sm text-stone-500 font-normal">${sub}</span></span></button>`;
  const empty = beans().length === 0;
  return `
  <header class="flex items-center justify-between mb-4 gap-4 h-20" data-header>
    <div class="min-w-0">
      <h1 class="text-4xl font-semibold tracking-tight whitespace-nowrap truncate" data-fit>${quick ? 'Good morning' : 'Pick a coffee'}</h1>
      <p class="text-xl text-stone-500 mt-1 whitespace-nowrap truncate" data-fit>${S.reorder ? 'Scan a code to reorder' : S.arrange ? 'Drag to move, eye to hide' : `${D.total_bags || 0} bags in the freezer`}</p>
    </div>
    <div class="flex gap-2 items-center shrink-0">
      ${S.arrange ? pill(false, 'hidden', 'eye-off', 'Hidden beans', `${hid} hidden`, '', false)
        : pill(S.reorder, low ? 'reorder' : 'noop', 'shopping-cart', 'Reorder', S.reorder ? 'Tap to finish' : low ? `${low} running low` : 'Nothing low', low ? 'border-red-300 bg-red-50 text-red-700' : '', !low)}
      ${S.arrange ? `<button class="${pB} h-20 w-56 text-2xl" data-a="arrange-done">${icon('check', 'w-8 h-8')}Done</button>`
        : pill(quick, 'quick-toggle', 'sunrise', 'Quick mode', `${quick ? 'On until' : 'Auto before'} ${cutoff()}`, 'border-brew-500 bg-brew-50 text-brew-700', true)}
      ${[['scan', 'scan-line', 'Scan'], ['add', 'circle-plus', 'Add'], ['dash', 'chart-column', 'Stats'], ['prefs', 'settings', 'Settings']].map(([a, ic, l]) => `<button class="${btn} flex-col gap-1 h-20 w-20 rounded-3xl text-stone-600 hover:bg-stone-100${off}" data-a="${a}">${icon(ic, 'w-8 h-8')}<span class="text-sm">${l}</span></button>`).join('')}
    </div>
  </header>
  <div class="grid grid-cols-4 gap-4" data-grid>
    ${quick ? '' : (D.reminders_due || []).map(remTile).join('')}
    ${empty ? `<button class="col-span-2 rounded-3xl border-2 border-dashed border-stone-300 p-8 h-64 flex flex-col items-center justify-center gap-4 text-stone-600 hover:bg-stone-100" data-a="add">${icon('circle-plus', 'w-16 h-16')}<span class="text-3xl font-semibold">Add your first beans</span><span class="text-xl text-stone-500">Photograph the bag and confirm the details</span></button>` : ''}
    ${vis.map(card).join('')}
    ${quick || empty ? '' : jarTile()}
  </div>`;
}

// ---------- bean screens ----------
function beanHead(b, w = 'w-48') {
  return `<div class="flex flex-col items-center text-center">
        <div class="${w}">${art(b, 'w-full')}</div>
        <h2 class="text-4xl font-semibold mt-3">${esc(b.name)}</h2>
        <div class="flex flex-wrap justify-center gap-2 mt-3 h-9 overflow-hidden">${chips(b.notes, 'text-xl')}</div>
        ${b.odds ? '' : stockTiles(b)}
      </div>`;
}
function pick() {
  const b = S.bean;
  if (quickOn()) {
    const m = b.usual_method || 'esp', r = b.recipes[m], esp = m === 'esp', other = esp ? 'fil' : 'esp';
    const cells = [['Grind', r.grind], ['Dose', r.dose + ' g'], [esp ? 'Out' : 'Water', r.yield_g + ' g']];
    return shell(`
    <div class="${TWO} items-center" data-view="quick-pick">
      ${beanHead(b, 'w-40')}
      <div class="flex flex-col gap-4">
        <p class="text-2xl text-stone-500 flex items-center gap-3">${mIcon(m, 'w-8 h-8')}${esp ? 'Espresso' : 'Filter on the Hario Switch'}, your usual for this bean</p>
        <div class="grid grid-cols-3 gap-4">${cells.map((c, i) => `<div class="rounded-3xl bg-white border ${i === 0 ? 'border-brew-500 ring-2 ring-brew-500' : 'border-stone-200'} py-4 text-center"><div class="text-5xl font-semibold">${c[1]}</div><div class="text-xl text-stone-500 mt-1">${c[0]}</div></div>`).join('')}</div>
        ${planned(r)}
        ${takeBox(b, m)}
        <button class="${primary} w-full" data-a="used-one">${icon('check', 'w-10 h-10')}Used one</button>
        <div class="grid grid-cols-3 gap-4">
          <button class="${oB} h-20 text-xl" data-a="method" data-m="${other}">${mIcon(other, 'w-7 h-7')}${mName(other)}</button>
          <button class="${oB} h-20 text-xl whitespace-nowrap px-3" data-a="log-now">${icon(voiceOK() ? 'mic' : 'mic-off', 'w-7 h-7')}With a note</button>
          <button class="${oB} h-20 text-xl" data-a="full">${icon('sliders-horizontal', 'w-7 h-7')}Full</button>
        </div>
      </div>
    </div>`, false);
  }
  const sz = SIZE();
  return shell(`
    <div class="${TWO} items-center" data-view="pick">
      ${beanHead(b)}
      <div class="grid grid-cols-1 gap-5">
        ${['esp', 'fil'].map((m) => `<button class="${oB} h-52 flex-col text-4xl font-semibold gap-3" data-a="method" data-m="${m}">${mIcon(m, 'w-16 h-16')}${mName(m)}<span class="flex items-center gap-2 text-xl font-normal h-9"><span class="rounded-full bg-stone-100 px-4 py-1 text-stone-600">Grind ${b.recipes[m].grind}</span>${b.recipes[m].dialled ? '' : `<span class="rounded-full bg-amber-100 px-4 py-1 text-amber-800">Dialling in</span>`}${!isShelf(b) && !(stockOf(b, sz[m]) > 0) && b.total_bags ? `<span class="rounded-full bg-amber-100 px-4 py-1 text-amber-800 flex items-center gap-1.5">${icon('triangle-alert', 'w-4 h-4')}No ${sz[m]} g bags</span>` : ''}</span></button>`).join('')}
        ${isShelf(b) ? `<button class="${oB} h-20 text-xl" data-a="freeze">${icon('snowflake', 'w-7 h-7')}Move to freezer</button>` : ''}
      </div>
    </div>`, false);
}
function recipeOf() { return S.bean.recipes[S.method]; }
function recipeView() {
  if (S.draft) return editRecipe();
  const b = S.bean, r = recipeOf(), esp = S.method === 'esp';
  const cells = esp ? [['Grind', r.grind], ['Dose', r.dose + ' g'], ['Out', r.yield_g + ' g'], ['Time', fmt(r.time_s)], ['Temp', r.temp_c + '°']] : [['Grind', r.grind], ['Dose', r.dose + ' g'], ['Water', r.yield_g + ' g'], ['Temp', r.temp_c + '°']];
  let prev = 0;
  const steps = esp ? '' : `
      <ol class="text-left" data-timeline>
        ${(r.steps || []).map((st, i, a) => { const add = st.total != null ? st.total - prev : null; if (st.total != null) prev = st.total; return `<li class="grid grid-cols-[6rem_3rem_1fr] min-h-[5.5rem]">
          <span class="text-3xl font-semibold tabular-nums text-right pt-1 text-stone-500">${fmt2(st.at)}</span>
          <span class="relative flex justify-center">
            <span class="absolute w-1 bg-brew-200 ${i === 0 ? 'top-5' : 'top-0'} ${i === a.length - 1 ? 'h-5' : 'bottom-0'}"></span>
            <span class="relative mt-2.5 h-6 w-6 rounded-full border-4 border-brew-600 ${st.total != null ? 'bg-brew-600' : 'bg-stone-50'}"></span>
          </span>
          <span class="pb-6">
            <span class="flex flex-wrap items-center gap-3">
              ${st.total != null ? `<span class="text-4xl font-semibold tabular-nums">${st.total} g</span>` : ''}
              ${st.valve ? `<span class="inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xl font-medium ${st.valve === 'close' ? 'bg-stone-900 text-white' : 'bg-brew-100 text-brew-700'}">${icon(st.valve === 'close' ? 'circle-stop' : 'circle-play', 'w-5 h-5')}${st.valve === 'close' ? 'Close' : 'Open'}</span>` : ''}
            </span>
            <span class="flex items-center gap-2 mt-1">${st.label ? `<span class="text-xl text-stone-500">${esc(st.label)}</span>` : ''}${add ? `<span class="rounded-full bg-stone-100 px-3 py-0.5 text-lg text-stone-600 tabular-nums">+${add} g</span>` : ''}</span>
          </span>
        </li>`; }).join('')}
      </ol>`;
  const tiles = `<div class="grid grid-cols-2 gap-4">
        ${cells.map((c, i) => `<div class="rounded-3xl bg-white border border-stone-200 py-3 text-center ${esp && i === cells.length - 1 ? 'col-span-2' : ''}"><div class="text-5xl font-semibold">${c[1]}</div><div class="text-xl text-stone-500 mt-1">${c[0]}</div></div>`).join('')}
      </div>`;
  return shell(`
    <div class="${TWO} items-start" data-view="recipe-${S.method}">
     <div class="flex flex-col gap-4">
      <div class="flex items-center gap-5">
        <div class="w-20 shrink-0">${b.odds ? jar('w-20 h-24') : art(b)}</div>
        <div class="min-w-0">
          <h2 class="text-3xl font-semibold truncate" data-fit>${esc(b.name)}</h2>
          <p class="text-lg text-stone-500 mt-1 flex items-center gap-2 min-w-0">${mIcon(S.method, 'w-6 h-6')}<span class="truncate" data-fit>${esp ? 'Espresso' : 'Filter, Hario Switch'}</span></p>
        </div>
        <button class="${oB} h-16 text-xl ml-auto px-5 shrink-0" data-a="rec-edit">${icon('pencil', 'w-6 h-6')}Edit</button>
      </div>
      ${planned(r)}
      ${b.odds ? '' : takeBox(b, S.method)}
      ${esp ? '' : tiles}
      <button class="${primary} w-full" data-a="pull">${mIcon(S.method, 'w-9 h-9')}${esp ? 'Pull the shot' : 'Brew'}</button>
     </div>
     <div>${esp ? tiles : steps}</div>
    </div>`);
}
function editRecipe() {
  const b = S.bean, d = S.draft, esp = S.method === 'esp';
  const micLbl = S.rec === 'rec' && S.recFor === 'recipe' ? 'Stop' : S.rec === 'busy' && S.recFor === 'recipe' ? 'Reading' : 'Dictate';
  const head = `<div class="flex items-center justify-between h-20 gap-3">
      <div class="flex items-center gap-4 min-w-0"><div class="w-14 shrink-0">${b.odds ? jar('w-14 h-16') : art(b)}</div><div class="min-w-0"><h2 class="text-3xl font-semibold truncate flex items-center gap-2">${mIcon(S.method, 'w-8 h-8')}${esp ? 'Espresso' : 'Filter'} recipe for ${esc(b.name)}</h2><p class="text-lg text-stone-500 truncate">Tap a number to type it, or drag it</p></div></div>
      <div class="flex gap-3 shrink-0">
        <button class="${btn} flex-col gap-1 h-20 w-20 rounded-3xl border ${S.recFor === 'recipe' && S.rec ? 'border-brew-500 bg-brew-50 text-brew-700' : 'border-stone-200 bg-white text-stone-600'}" data-a="rec-dictate" ${voiceOK() ? '' : 'disabled'} aria-label="${voiceOK() ? 'Dictate recipe' : 'Voice not configured'}">${icon(voiceOK() ? 'mic' : 'mic-off', 'w-8 h-8' + (S.rec === 'rec' && S.recFor === 'recipe' ? ' blink' : ''))}<span class="text-sm">${voiceOK() ? micLbl : 'No voice'}</span></button>
        <button class="${oB} h-20 w-36 text-2xl" data-a="rec-cancel">Cancel</button><button class="${pB} h-20 w-40 text-2xl" data-a="rec-save">${icon('check', 'w-8 h-8')}Save</button></div>
    </div>`;
  let body;
  if (esp) {
    body = `<div class="grid grid-cols-3 gap-4 mt-6">
      ${stepper('rec', 'grind', 'Grind', d.grind, '', 1)}${stepper('rec', 'dose', 'Dose', d.dose, 'g', 1)}${stepper('rec', 'yield', 'Out', d.yield, 'g', 1)}
      ${stepper('rec', 'time', 'Time', d.time >= 60 ? fmt2(d.time) : d.time, d.time >= 60 ? '' : 's', 1)}${stepper('rec', 'temp', 'Temp', d.temp, '°', 1)}
    </div>`;
  } else {
    const sel = Math.min(S.stepSel || 0, d.steps.length - 1), st = d.steps[sel] || { at: 0 };
    const mode = d.pour_mode || 'total';
    const list = d.steps.map((x, i) => `<button class="w-full h-14 grid grid-cols-[4.5rem_1.5rem_minmax(0,1fr)_5rem] items-center gap-3 px-4 rounded-2xl border text-left ${i === sel ? 'border-brew-600 bg-brew-50 ring-2 ring-brew-600' : 'border-stone-200 bg-white hover:bg-stone-100'}" data-a="st-sel" data-i="${i}">
        <span class="text-2xl font-semibold tabular-nums text-stone-500">${fmt2(x.at)}</span>
        <span class="h-4 w-4 rounded-full border-4 border-brew-600 ${x.total != null ? 'bg-brew-600' : 'bg-white'} justify-self-center"></span>
        <span class="text-xl truncate flex items-center">${esc(x.label || 'Pour')}${x.valve ? `<span class="ml-2 shrink-0 rounded-full px-3 py-0.5 text-base ${x.valve === 'close' ? 'bg-stone-900 text-white' : 'bg-brew-100 text-brew-700'}">${x.valve === 'close' ? 'Close' : 'Open'}</span>` : ''}</span>
        <span class="text-2xl font-semibold tabular-nums text-right">${x.total == null ? '' : mode === 'add' ? '+' + x.add + ' g' : x.total + ' g'}</span>
      </button>`).join('');
    body = `<div class="grid grid-cols-4 gap-4 mt-4">
        ${stepper('rec', 'grind', 'Grind', d.grind, '', 1)}${stepper('rec', 'dose', 'Dose', d.dose, 'g', 1)}${stepper('rec', 'temp', 'Temp', d.temp, '°', 1)}
        <div class="rounded-3xl bg-stone-100 p-4 flex flex-col items-center justify-center"><div class="text-lg text-stone-500">Water</div><div class="text-5xl font-semibold tabular-nums mt-1 h-16 flex items-center">${d.yield} <span class="text-2xl text-stone-400 font-medium ml-1">g</span></div></div>
      </div>
      <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-6 mt-4 items-start">
        <div class="flex flex-col gap-2">
          ${seg('pour-mode', [['total', 'Scale total'], ['add', 'Water added']], mode)}
          ${list}
          <button class="${oB} h-14 text-xl w-full" data-a="st-add" ${d.steps.length >= 8 ? 'disabled' : ''}>${icon('plus', 'w-6 h-6')}Add step</button>
        </div>
        <div class="rounded-3xl bg-white border border-stone-200 p-5 flex flex-col gap-4">
          <div class="flex items-center justify-between h-10"><span class="text-2xl font-semibold">Step ${sel + 1}</span>
            <button class="${btn} h-12 px-4 rounded-2xl text-lg text-stone-500 hover:text-red-700 hover:bg-red-50" data-a="st-del" data-i="${sel}" ${d.steps.length < 2 ? 'disabled' : ''}>${icon('trash-2', 'w-5 h-5')}Remove</button></div>
          <div class="grid grid-cols-2 gap-4">
            ${stepper('st', sel + '.at', 'Time', fmt2(st.at), '', 5)}
            ${st.total != null ? (mode === 'add' ? stepper('st', sel + '.add', 'Water to add', st.add, 'g', 5) : stepper('st', sel + '.total', 'Scale total', st.total, 'g', 5)) : `<button class="${oB} h-full min-h-[8rem] flex-col text-xl" data-a="st-pour" data-i="${sel}">${icon('plus', 'w-7 h-7')}Add a pour</button>`}
          </div>
          ${seg('st-valve', [['close', 'Close'], ['open', 'Open'], ['', 'No change']], st.valve || '')}
          ${seg('st-label', [['Bloom', 'Bloom'], ['Pour', 'Pour'], ['Swirl', 'Swirl'], ['Drain', 'Drain'], ['Done', 'Done']], st.label || 'Pour')}
        </div>
      </div>`;
  }
  return page(`<div data-view="editor-${S.method}">${head}${body}</div>`);
}

const TASTES = ['Sour', 'Bitter', 'Thin', 'Balanced', 'Sweet', 'Syrupy'];
function logView() {
  const L = S.log, esp = S.method === 'esp', mine = S.recFor === 'log';
  let mic;
  if (!voiceOK()) mic = `<span class="flex items-center gap-3 text-stone-400 text-2xl">${icon('mic-off', 'w-10 h-10')}Voice not configured</span>`;
  else if (mine && S.rec === 'rec') mic = `<span class="blink text-brew-600 flex items-center gap-3 text-2xl">${icon('mic', 'w-10 h-10')}Listening, tap to stop</span>`;
  else if (mine && S.rec === 'busy') mic = `<span class="text-brew-600 flex items-center gap-3 text-2xl">${icon('loader-circle', 'w-10 h-10 animate-spin')}Working it out</span>`;
  else mic = `<span class="flex items-center gap-3 text-brew-700 text-2xl">${icon('mic', 'w-10 h-10')}${S.heard ? 'Say it again' : 'Tap and tell me'}</span>`;
  return shell(`
    <div class="${TWO} items-center" data-view="log">
     <div class="text-center">
      <h2 class="text-4xl font-semibold">How did it go?</h2>
      <button class="${btn} w-full mt-5 h-44 rounded-3xl border-2 ${!voiceOK() ? 'border-stone-200 bg-stone-100' : mine && S.rec ? 'border-brew-500 bg-brew-50' : 'border-brew-200 bg-brew-50/50 hover:bg-brew-50'}" data-a="voice" ${voiceOK() ? '' : 'disabled'} data-mic>${mic}</button>
      <p class="h-14 mt-3 text-xl ${S.heard ? 'text-stone-500' : 'text-stone-400 text-lg'} line-clamp-2" data-heard>${S.heard ? `“${esc(S.heard)}”` : voiceOK() ? 'e.g. “17, 25 seconds, 48 out, bit sour. Go finer next time, 16”' : 'Set the numbers by hand'}</p>
      <div class="flex flex-wrap justify-center gap-3 mt-4">${TASTES.map((t) => `<button class="${btn} h-16 px-6 rounded-full border text-xl ${L.tags.includes(t) ? 'border-brew-500 bg-brew-50 text-brew-700' : 'border-stone-200 bg-white text-stone-600'}" data-a="tag" data-t="${t}" aria-pressed="${L.tags.includes(t)}">${t}</button>`).join('')}</div>
     </div>
     <div class="flex flex-col gap-4">
      <div class="grid grid-cols-2 gap-4">
        ${stepper('log', 'grind', 'Grind', L.grind, '', 1)}
        ${stepper('log', 'yield', esp ? 'Out' : 'Water', L.yield, 'g', esp ? 1 : 5)}
        ${stepper('log', 'time', 'Time', esp ? L.time : fmt2(L.time), esp ? 's' : '', esp ? 1 : 5)}
        ${stepper('log', 'next', 'Grind next time', L.next, '', 1, L.next !== L.grind ? 'bg-amber-50 border-amber-200' : '')}
      </div>
      ${S.bean.odds ? '' : `<button class="${btn} h-20 rounded-3xl border text-2xl ${L.dialled ? 'border-brew-500 bg-brew-50 text-brew-700' : 'border-stone-200 bg-white text-stone-600'}" data-a="dialled" aria-pressed="${!!L.dialled}">${icon(L.dialled ? 'circle-check' : 'circle', 'w-8 h-8')}${mName(S.method)} dialled in</button>`}
      <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-4">
        <button class="${primary}" data-a="save" ${S.busy ? 'disabled' : ''}>Save</button>
        <button class="${oB} h-28 text-2xl" data-a="save-skip" ${S.busy ? 'disabled' : ''}>Skip notes</button>
      </div>
     </div>
    </div>`);
}

/** Code and section the server will assign on freeze (mirrors kiosk/logic.py next_code and assign_section). */
function freezePreview(all) {
  const nums = all.map((b) => /^B(\d+)$/.exec(b.code)).filter(Boolean).map((m) => +m[1]);
  const code = 'B' + String(Math.max(0, ...nums) + 1).padStart(2, '0');
  const sections = (D.settings && D.settings.sections) || [], used = {};
  all.filter((b) => b.kind === 'frozen' && b.section && b.total_bags > 0).forEach((b) => { used[b.section] = (used[b.section] || 0) + 1; });
  const section = sections.find((s) => !used[s]) ?? sections.reduce((a, s) => (used[s] < used[a] ? s : a), sections[0]) ?? null;
  return { code, section };
}
function freezeView() {
  const b = S.bean, z = S.fz, sz = SIZE(), used = z.n18 * sz.esp + z.n15 * sz.fil, left = z.grams - used;
  return shell(`
    <div class="${TWO} items-start" data-view="freeze">
      <div class="flex flex-col items-center text-center">
        <div class="w-44">${art(b)}</div>
        <h2 class="text-4xl font-semibold mt-4">Move ${esc(b.name)} to the freezer</h2>
        <div class="mt-6 w-full rounded-3xl bg-white border border-stone-200 p-6 text-left">
          <div class="text-lg text-stone-500">Write on each bag</div>
          <div class="text-6xl font-semibold tracking-wide mt-1" data-fz-code>${esc(z.code)}</div>
          ${z.section ? `<div class="text-xl text-stone-600 mt-3 flex items-center gap-2" data-fz-section>${icon('box', 'w-6 h-6')}Put them in section ${esc(z.section)}</div>` : ''}
        </div>
      </div>
      <div class="flex flex-col gap-4">
        ${stepper('fz', 'grams', 'Beans in the bag', z.grams, 'g', 5)}
        <div class="grid grid-cols-2 gap-4">${stepper('fz', 'n18', `Espresso bags, ${sz.esp} g`, z.n18, '', 1)}${stepper('fz', 'n15', `Filter bags, ${sz.fil} g`, z.n15, '', 1)}</div>
        <div class="rounded-3xl border px-6 h-20 text-xl flex items-center justify-between gap-3 ${left < 0 ? 'border-red-300 bg-red-50 text-red-700' : 'border-stone-200 bg-white text-stone-600'}">
          <span>${left < 0 ? `${-left} g short` : `${left} g left over`}</span>
          ${left > 0 ? `<button class="${btn} h-14 px-4 rounded-2xl border text-lg ${z.toJar ? 'border-brew-500 bg-brew-50 text-brew-700' : 'border-stone-200 bg-white'}" data-a="fz-jar" aria-pressed="${z.toJar}">${icon(z.toJar ? 'circle-check' : 'circle', 'w-6 h-6')}Into the odds jar</button>` : ''}
        </div>
        <button class="${primary} w-full" data-a="fz-save" ${left < 0 || used === 0 || S.busy ? 'disabled' : ''}>${icon('snowflake', 'w-9 h-9')}Freeze ${z.n18 + z.n15} bags</button>
      </div>
    </div>`);
}
function doneView() {
  const d = S.done;
  return shell(`
    <div class="flex flex-col items-center text-center max-w-3xl mx-auto w-full" data-view="done">
      <div class="w-40">${art(d.bean || {})}</div>
      <h2 class="text-4xl font-semibold mt-4">${esc(d.title)}</h2>
      ${d.code ? `<div class="mt-6 w-full grid grid-cols-2 gap-4">
        <div class="rounded-3xl bg-white border border-stone-200 p-6"><div class="text-xl text-stone-500">Write on each bag</div><div class="text-7xl font-semibold tracking-wide mt-2" data-write-code>${esc(d.code)}</div></div>
        <div class="rounded-3xl bg-white border border-stone-200 p-6"><div class="text-xl text-stone-500">Freezer section</div><div class="text-7xl font-semibold tracking-wide mt-2" data-section>${esc(d.section || '–')}</div></div>
      </div>` : `<p class="text-2xl text-stone-500 mt-4">${esc(d.sub || '')}</p>`}
      <button class="${primary} w-full mt-8" data-a="close">${icon('check', 'w-10 h-10')}Done</button>
    </div>`, false);
}

function jarBean() {
  const J = D.jar || { items: [], grams: 0, recipes: null };
  return { odds: true, id: 'jar', name: 'Odds and ends', notes: [], color: '#A8A29E', recipes: J.recipes };
}
function oddsView() {
  const J = D.jar, total = J ? J.grams : 0, mine = S.recFor === 'odds', items = J ? J.items : [];
  const cap = J && J.capacity_g;
  return shell(`
    <div class="${TWO} items-center" data-view="odds">
      <div class="flex items-end justify-center gap-8">
        ${jar('h-[24rem]', items)}
        <div class="pb-4"><div class="text-2xl text-stone-500">${J ? `Jar ${J.number}` : 'No jar open'}</div><div class="text-7xl font-semibold tabular-nums">${total} g</div><p class="text-2xl text-stone-500 mt-1">about ${Math.floor(total / 18)} ${Math.floor(total / 18) === 1 ? 'shot' : 'shots'}</p>
        ${J ? `<p class="text-xl mt-4 rounded-full px-4 py-2 inline-flex items-center gap-2 whitespace-nowrap ${J.warn ? 'bg-amber-100 text-amber-800' : 'bg-white border border-stone-200 text-stone-600'}">${icon('calendar', 'w-5 h-5')}Use by ${fmtDate(J.use_by)}</p><p class="text-lg ${J.warn ? 'text-amber-800' : 'text-stone-500'} mt-2">${J.days_left} ${J.days_left === 1 ? 'day' : 'days'} left</p>` : ''}</div>
      </div>
      <div class="flex flex-col gap-4">
        <div class="grid grid-cols-2 gap-3 h-[11.5rem] content-start overflow-hidden">${items.slice(0, 4).map((x) => `<div class="flex items-center gap-3 rounded-3xl bg-white border border-stone-200 p-3 h-[5.5rem]"><div class="w-12 shrink-0">${art(x)}</div><div class="min-w-0"><div class="text-xl font-semibold leading-tight truncate">${esc(x.name)}</div><div class="text-lg text-stone-500">${x.grams} g</div></div></div>`).join('')}${items.length > 4 ? '' : ''}${!items.length ? `<p class="col-span-2 text-xl text-stone-400 py-6 text-center">Empty. Add leftovers from any bag.</p>` : ''}</div>
        <div class="grid grid-cols-2 gap-4">
          <button class="${pB} h-28 text-2xl" data-a="odds-brew" data-m="esp" ${total < 15 || !J ? 'disabled' : ''}>${mIcon('esp', 'w-8 h-8')}Espresso</button>
          <button class="${pB} h-28 text-2xl" data-a="odds-brew" data-m="fil" ${total < 15 || !J ? 'disabled' : ''}>${mIcon('fil', 'w-8 h-8')}Filter</button>
        </div>
        <button class="${oB} h-16 text-xl" data-a="jar-new" ${J ? '' : 'disabled'}>${icon('archive-restore', 'w-6 h-6')}Bin the rest and start Jar ${J ? J.number + 1 : 1}</button>
        <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-4">
          <button class="${oB} h-24 text-2xl" data-a="odds-pick" ${cap && total >= cap ? 'disabled' : ''}>${icon('plus', 'w-8 h-8')}Add leftovers</button>
          <button class="${oB} h-24 text-2xl ${mine && S.rec ? 'border-brew-500 bg-brew-50' : ''}" data-a="odds-voice" ${voiceOK() ? '' : 'disabled'} aria-label="${voiceOK() ? 'Add leftovers by voice' : 'Voice not configured'}">${!voiceOK() ? icon('mic-off', 'w-9 h-9') : mine && S.rec === 'rec' ? `<span class="blink text-brew-600">${icon('mic', 'w-9 h-9')}</span>` : mine && S.rec === 'busy' ? icon('loader-circle', 'w-9 h-9 animate-spin') : icon('mic', 'w-9 h-9')}</button>
        </div>
      </div>
    </div>`, false);
}
function oddsAdd() {
  const A = S.add;
  if (!A.id) return shell(`
    <h2 class="text-4xl font-semibold text-center">Which bean is it from?</h2>
    <div class="grid grid-cols-6 gap-4 mt-6" data-view="odds-bean">${visBeans().slice(0, 12).map((b) => `<button class="bag rounded-3xl bg-white border border-stone-200 p-3 hover:border-brew-200" data-a="odds-bean" data-id="${b.id}"><div class="h-24 flex justify-center">${art(b, 'h-24')}</div><div class="mt-2 text-lg font-semibold truncate">${esc(b.name)}</div></button>`).join('')}</div>`);
  const b = findBean(A.id);
  return shell(`
    <div class="${TWO} items-center" data-view="odds-add">
      <div class="flex flex-col items-center text-center"><div class="w-44">${art(b)}</div><h2 class="text-4xl font-semibold mt-4">${esc(b.name)}</h2></div>
      <div class="flex flex-col gap-5">
        ${stepper('add', 'g', 'How much', A.g, 'g', 1)}
        <div class="grid grid-cols-4 gap-3">${[5, 10, 15, 20].map((n) => `<button class="${oB} h-20 text-2xl ${A.g === n ? 'border-brew-500 bg-brew-50 text-brew-700' : ''}" data-a="odds-quickg" data-g="${n}">${n} g</button>`).join('')}</div>
        <button class="${primary} w-full" data-a="odds-addsave" ${S.busy ? 'disabled' : ''}>${icon('plus', 'w-9 h-9')}Add to the jar</button>
      </div>
    </div>`);
}

function qrView() {
  const b = S.qr;
  return shell(`
    <div class="flex flex-col items-center text-center" data-view="qr">
      <h2 class="text-4xl font-semibold">Reorder ${esc(b.name)}</h2>
      <p class="text-2xl text-stone-500 mt-2">Scan with your phone to open the shop page</p>
      <img src="api/beans/${b.id}/qr.svg" alt="Reorder code for ${esc(b.name)}" class="mt-6 h-96 w-96 bg-white rounded-3xl border border-stone-200 p-4">
    </div>`, false);
}

function hiddenView() {
  const h = (S.all || []).filter((b) => b.hidden);
  return shell(`<div data-view="hidden"><h2 class="text-4xl font-semibold text-center">Hidden beans</h2>
    <p class="text-xl text-stone-500 text-center mt-2">Their history stays in the stats</p>
    ${h.length ? `<div class="grid grid-cols-4 gap-5 mt-6">${h.slice(0, 8).map((b) => `<div class="rounded-3xl bg-white border border-stone-200 p-4 flex flex-col"><div class="opacity-50 grayscale h-24 flex justify-center">${art(b, 'h-24')}</div><div class="mt-2 text-2xl font-semibold truncate">${esc(b.name)}</div><div class="text-lg text-stone-500">${isShelf(b) ? 'Fresh' : bagsN(b.total_bags)}</div><button class="${oB} h-16 text-xl mt-3 w-full" data-a="unhide" data-id="${b.id}">${icon('eye', 'w-6 h-6')}Show again</button></div>`).join('')}</div>`
      : `<p class="text-2xl text-stone-400 text-center mt-10">Nothing hidden</p>`}</div>`, false);
}

// ---------- Settings ----------
const REM_PRESETS = [['Backflush the machine', 'droplets', 7], ['Clean the grinder', 'brush', 21], ['Clean the shower screen', 'shower-head', 14], ['Descale the boiler', 'flask-conical', 60], ['Change the water filter', 'filter', 60], ['Replace the group gasket', 'circle-dashed', 180], ['Clean the drip tray', 'trash', 3], ['Wipe the steam wand', 'wind', 1]];
function prefsView() {
  const C = S.cfg;
  const row = (ic, title, sub, ctrl) => `<div class="flex items-center gap-4 px-6 py-4 min-h-[6rem]"><span class="h-12 w-12 rounded-2xl bg-brew-50 text-brew-700 flex items-center justify-center shrink-0">${icon(ic, 'w-7 h-7')}</span><div class="min-w-0 flex-1"><div class="text-xl font-semibold truncate">${title}</div>${sub ? `<div class="text-lg text-stone-500 truncate">${sub}</div>` : ''}</div>${ctrl}</div>`;
  const group = (t, rows) => `<section><h3 class="text-lg font-semibold text-stone-500 uppercase tracking-wide px-2 mb-2">${t}</h3><div class="rounded-3xl bg-white border border-stone-200 divide-y divide-stone-100">${rows.join('')}</div></section>`;
  const rems = S.rems || [];
  const rem = rems.map((r, i) => {
    const left = r.due_in, pct = Math.max(0, Math.min(100, r.days_since / r.every_days * 100));
    return row(r.icon || 'bell', esc(r.name), `<span class="flex items-center gap-3 mt-1"><span class="h-2.5 w-40 rounded-full bg-stone-100 overflow-hidden"><span class="block h-full rounded-full ${left <= 0 ? 'bg-amber-500' : 'bg-brew-500'}" style="width:${pct}%"></span></span><span class="${left <= 0 ? 'text-amber-800' : ''}">${left <= 0 ? (left < 0 ? `Due ${-left} ${left === -1 ? 'day' : 'days'} ago` : 'Due today') : `${left} days left`}</span></span>`,
      `<div class="flex items-center gap-3"><span class="text-lg text-stone-500">Every</span>${mini('rem', String(i), r.every_days, 'd', 1, r.name + ' every')}<button class="${oB} h-14 text-lg px-4" data-a="rem-done" data-id="${r.id}">${icon('check', 'w-5 h-5')}Done</button><button class="${btn} h-14 w-14 rounded-2xl text-stone-500 hover:text-red-700 hover:bg-red-50" data-a="rem-del" data-id="${r.id}" aria-label="Remove ${esc(r.name)}">${icon('trash-2', 'w-6 h-6')}</button></div>`);
  });
  const hidden = (S.all || []).filter((b) => b.hidden).length;
  return page(`<div data-view="settings">
    <div class="flex items-center justify-between h-20">
      <h2 class="text-4xl font-semibold">Settings</h2>
      <button class="${ghostIcon}" data-a="close" aria-label="Close">${icon('x', 'w-9 h-9')}</button>
    </div>
    <div class="flex flex-col gap-6 mt-4 pb-6">
      <div class="grid grid-cols-2 gap-6 items-start">
        ${group('Mornings', [row('sunrise', 'Quick mode', 'On until this time', mini('cfg', 'quick_until', C.quick_until, '', 15, 'Quick mode until'))])}
        ${group('Grinder', [row('crosshair', 'DF54 zero point', C.zero_set_at ? `Last set ${fmtDate(C.zero_set_at)}` : 'Not set yet', `<button class="${oB} h-14 text-lg px-5" data-a="grinder">Set zero${icon('chevron-right', 'w-5 h-5')}</button>`)])}
      </div>
      ${group('Beans', [
        row('shopping-cart', 'Running low at', 'Shows the reorder code', mini('cfg', 'low_at', C.low_at, '', 1, 'Running low at')),
        row('eye-off', 'Hide empty bags after', 'If you haven\'t opened a reorder code', mini('cfg', 'auto_hide_days', C.auto_hide_days, 'd', 1, 'Hide empty bags after')),
        row('snowflake', 'Odds and ends use by', 'From the day a jar starts', mini('cfg', 'jar_days', C.jar_days, 'd', 5, 'Jar use by')),
        row('list', 'All beans', `${hidden} of ${(S.all || []).length} hidden`, `<button class="${oB} h-14 text-lg px-5" data-a="manage">Manage${icon('chevron-right', 'w-5 h-5')}</button>`)])}
      ${group('Reminders', [...rem, `<div class="px-6 py-4"><button class="${oB} h-14 text-lg w-full" data-a="rem-add">${icon('plus', 'w-5 h-5')}Add a reminder</button></div>`])}
    </div>
  </div>`);
}
function remAddView() {
  const have = new Set((S.rems || []).map((r) => r.name));
  const opts = REM_PRESETS.filter(([n]) => !have.has(n));
  return shell(`<div data-view="rem-add"><h2 class="text-4xl font-semibold text-center">Add a reminder</h2>
    ${opts.length ? `<div class="grid grid-cols-4 gap-4 mt-8">${opts.map(([n, ic, d]) => `<button class="rounded-3xl bg-white border border-stone-200 p-5 h-44 flex flex-col items-start justify-between text-left hover:border-brew-200" data-a="rem-pick" data-n="${esc(n)}" data-ic="${ic}" data-d="${d}"><span class="h-12 w-12 rounded-2xl bg-brew-50 text-brew-700 flex items-center justify-center">${icon(ic, 'w-7 h-7')}</span><span><span class="block text-xl font-semibold leading-tight">${esc(n)}</span><span class="block text-lg text-stone-500 mt-1">Every ${d} ${d === 1 ? 'day' : 'days'}</span></span></button>`).join('')}</div>`
      : `<p class="text-2xl text-stone-400 text-center mt-10">Every reminder is already set</p>`}</div>`);
}
function grinderView() {
  const z0 = +(D.settings.zero_point || 0), d = S.zeroDraft, diff = d - z0;
  const ex = visBeans().find((b) => b.recipes && b.recipes.esp);
  return shell(`
    <div class="${TWO} items-center" data-view="grinder">
      <div class="text-center">
        <span class="inline-flex text-brew-600">${icon('settings-2', 'w-24 h-24')}</span>
        <h2 class="text-4xl font-semibold mt-4">DF54 zero point</h2>
        <p class="text-2xl text-stone-500 mt-3">${D.settings.zero_set_at ? `Last set ${fmtDate(D.settings.zero_set_at)}. ` : ''}After a clean, close the burrs until they just touch and enter the dial number here.</p>
      </div>
      <div class="flex flex-col gap-5">
        ${stepper('zero', 'z', 'Dial reads at zero', d, '', 1)}
        <div class="rounded-3xl bg-white border border-stone-200 px-6 py-5 text-xl text-stone-600 min-h-[6rem] flex items-center"><span>${diff === 0 ? 'No change. Your grind numbers stay as they are.' : `Every grind number moves ${diff > 0 ? 'up' : 'down'} by ${Math.abs(diff)}.${ex ? ` ${esc(ex.name)} espresso becomes <b>${ex.recipes.esp.grind + diff}</b>, was ${ex.recipes.esp.grind}.` : ''}`}</span></div>
        <button class="${primary} w-full" data-a="zero-save" ${diff === 0 || S.busy ? 'disabled' : ''}>${icon('check', 'w-9 h-9')}Save new zero</button>
      </div>
    </div>`, S.from === 'prefs');
}

// ---------- Stats ----------
function beanStatus(b) {
  const ah = (D.settings && D.settings.auto_hide_days) || 7;
  if (isShelf(b)) return ['On the shelf', `${b.shelf_grams || 0} g`];
  if (b.hidden) return [b.auto_hidden ? 'Hidden automatically' : 'Hidden', b.total_bags ? bagsN(b.total_bags) : `Empty ${b.empty_days || 0} days`];
  if (b.empty) return [b.keep_empty ? 'Kept on Home' : `Hides in ${Math.max(0, ah - (b.empty_days || 0))} days`, `Empty ${b.empty_days || 0} days`];
  return ['On Home', bagsN(b.total_bags)];
}
function manager() {
  const F = { all: () => true, home: (b) => !b.hidden, hidden: (b) => b.hidden, empty: (b) => !isShelf(b) && b.empty };
  const all = S.all || [], list = all.filter(F[S.beanFilter]);
  const sw = (on, a, id, label) => `<button class="${btn} h-14 w-40 rounded-2xl border text-lg ${on ? 'border-brew-600 bg-brew-600 text-white' : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'}" data-a="${a}" data-id="${id}" aria-pressed="${on}">${label}</button>`;
  return `<div class="grid grid-cols-4 gap-2 mt-2" data-view="beans-manager">${[['all', 'All'], ['home', 'On Home'], ['hidden', 'Hidden'], ['empty', 'Empty']].map(([v, l]) => `<button class="${btn} h-14 rounded-2xl border text-lg ${S.beanFilter === v ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-200 bg-white text-stone-700'}" data-a="bm-filter" data-v="${v}">${l}<span class="rounded-full px-2.5 py-0.5 text-base tabular-nums ${S.beanFilter === v ? 'bg-white/20' : 'bg-stone-100 text-stone-600'}">${all.filter(F[v]).length}</span></button>`).join('')}</div>
    <div class="rounded-3xl bg-white border border-stone-200 divide-y divide-stone-100 mt-4">
      ${list.length ? list.map((b) => { const [st, sub] = beanStatus(b); return `<div class="grid grid-cols-[3.5rem_minmax(0,1fr)_12rem_10rem_10rem] items-center gap-4 px-6 py-3 min-h-[5.5rem]">
        <div class="w-12 ${b.hidden ? 'opacity-50 grayscale' : ''}">${art(b)}</div>
        <div class="min-w-0"><div class="text-xl font-semibold truncate">${esc(b.name)}</div><div class="flex items-center gap-2 mt-0.5 min-w-0"><span class="shrink-0 rounded-md bg-stone-100 px-2 py-0.5 text-base font-semibold text-stone-600">${esc(b.code)}</span><span class="text-lg text-stone-500 truncate">${esc(b.roaster || '')}</span></div></div>
        <div class="min-w-0"><div class="text-lg truncate ${/Hides/.test(st) ? 'text-amber-800' : 'text-stone-700'}">${st}</div><div class="text-base text-stone-500 truncate">${sub}</div></div>
        ${sw(!b.hidden, 'bm-home', b.id, `${icon(b.hidden ? 'eye-off' : 'eye', 'w-5 h-5')}On Home`)}
        ${isShelf(b) ? '<span></span>' : sw(!!b.keep_empty, 'bm-keep', b.id, `${icon('pin', 'w-5 h-5')}Keep empty`)}
      </div>`; }).join('') : `<p class="text-xl text-stone-400 text-center py-10">No beans here</p>`}
    </div>
    <p class="text-lg text-stone-500 mt-3 px-2">Keep empty leaves a finished bag on Home as a reminder to reorder. Other empty bags hide after ${(D.settings && D.settings.auto_hide_days) || 7} days unless you open their reorder code.</p>`;
}
const ROAST = { light: ['Light', 'bg-brew-200'], medium: ['Medium', 'bg-brew-500'], 'medium-dark': ['Medium-dark', 'bg-brew-700'], dark: ['Dark', 'bg-stone-800'], unknown: ['Unknown', 'bg-stone-200'] };
const ratio = (v) => v == null ? '–' : '1 : ' + (Math.round(v * 10) / 10);
function statsBody() {
  const T = S.stats;
  if (!T) return `<p class="text-2xl text-stone-400 text-center mt-16">Loading</p>`;
  const cups = T.cups || { total: 0, esp: 0, fil: 0 };
  const cardC = (inner, cls = '') => `<div class="rounded-3xl bg-white border border-stone-200 p-6 ${cls}">${inner}</div>`;
  const stat = (v, l, ic, sub) => cardC(`<div class="text-stone-500 text-lg flex items-center gap-2">${ic}${l}</div><div class="text-5xl font-semibold mt-2 tabular-nums">${v}</div><div class="text-base text-stone-500 mt-1">${sub}</div>`);
  const h3 = (t, sub = '') => `<div class="flex items-center justify-between gap-3"><h3 class="text-2xl font-semibold">${t}</h3><span class="text-base text-stone-500 flex items-center gap-2">${sub}</span></div>`;
  const fact = (v, l) => `<div class="rounded-2xl bg-stone-50 p-4"><div class="text-3xl font-semibold tabular-nums">${v}</div><div class="text-base text-stone-500 mt-1">${l}</div></div>`;
  const none = `<p class="text-lg text-stone-400 mt-5">No brews yet</p>`;
  const days = (d) => d == null ? `<span class="text-lg text-stone-300">–</span>` : d === 'in_progress' ? `<span class="h-10 px-3 rounded-full bg-amber-100 text-amber-800 text-base inline-flex items-center">In progress</span>` : `<span class="text-lg tabular-nums">${d} ${d === 1 ? 'day' : 'days'}</span>`;
  const legend = `${mIcon('esp', 'w-5 h-5')}Espresso<span class="w-3 h-3 rounded-full bg-brew-600"></span><span class="ml-3"></span>${mIcon('fil', 'w-5 h-5')}Filter<span class="w-3 h-3 rounded-full bg-brew-200"></span>`;
  const rows = T.most_used || [], max = rows.length ? Math.max(...rows.map((r) => r.esp + r.fil)) : 1;
  const dial = (T.dial_in && T.dial_in.beans) || [];
  const notes = T.notes || [], nmax = notes.length ? notes[0].cups : 1;
  const roasters = T.roasters || [], rc = ['bg-brew-600', 'bg-brew-500/70', 'bg-brew-200', 'bg-stone-200', 'bg-stone-100'];
  const N = T.numbers || {}, pct = (n) => cups.total ? Math.round(n / cups.total * 100) + '% of cups' : 'No cups yet';
  const streak = T.streak || { current: 0, longest: 0 };
  return `<div data-view="stats">
    <div class="grid grid-cols-4 gap-4 mt-4">
      ${stat(cups.total, 'Total cups', icon('coffee', 'w-5 h-5'), T.since ? 'Since ' + fmtDate(T.since) : 'No brews yet')}
      ${stat(cups.esp, 'Espresso', mIcon('esp', 'w-5 h-5'), pct(cups.esp))}
      ${stat(cups.fil, 'Filter', mIcon('fil', 'w-5 h-5'), pct(cups.fil))}
      ${stat(streak.current, 'Day streak', icon('flame', 'w-5 h-5'), `Longest ${streak.longest} ${streak.longest === 1 ? 'day' : 'days'}`)}
    </div>
    <div class="grid grid-cols-2 gap-4 mt-4">
      ${cardC(`${h3('Most used beans', legend)}
        ${rows.length ? `<div class="mt-5 flex flex-col gap-3">${rows.map((r) => `<div class="grid grid-cols-[2.5rem_9rem_minmax(0,1fr)_2.5rem] items-center gap-3"><div class="w-10">${art(r)}</div><span class="text-lg truncate">${esc(r.name)}</span><span class="h-6 rounded-full bg-stone-100 flex overflow-hidden"><span class="h-6 bg-brew-600" style="width:${r.esp / max * 100}%"></span><span class="h-6 bg-brew-200" style="width:${r.fil / max * 100}%"></span></span><span class="text-lg tabular-nums text-right">${r.esp + r.fil}</span></div>`).join('')}</div>` : none}`)}
      ${cardC(`${h3('Days to dial in', T.dial_in && T.dial_in.average_days != null ? `Average ${Math.round(T.dial_in.average_days * 10) / 10} days` : '')}
        ${dial.length ? `<div class="grid grid-cols-[2.5rem_minmax(0,1fr)_8.5rem_8.5rem] items-center gap-3 mt-5 text-base text-stone-500"><span></span><span></span><span class="flex items-center gap-1.5">${mIcon('esp', 'w-5 h-5')}Espresso</span><span class="flex items-center gap-1.5">${mIcon('fil', 'w-5 h-5')}Filter</span></div>
        <div class="mt-2 flex flex-col gap-3">${dial.map((r) => `<div class="grid grid-cols-[2.5rem_minmax(0,1fr)_8.5rem_8.5rem] items-center gap-3 h-10"><div class="w-10">${art(r)}</div><span class="text-lg truncate">${esc(r.name)}</span>${days(r.esp)}${days(r.fil)}</div>`).join('')}</div>` : none}`)}
    </div>
    <div class="grid grid-cols-3 gap-4 mt-4">
      ${cardC(`${h3('Roast profile')}
        ${(T.roast || []).length ? `<div class="flex h-8 rounded-full overflow-hidden mt-5">${T.roast.map((r) => `<span class="${(ROAST[r.level] || ROAST.unknown)[1]}" style="width:${r.pct}%"></span>`).join('')}</div>
        <div class="mt-4 flex flex-col gap-2">${T.roast.map((r) => `<div class="flex items-center justify-between text-lg"><span class="flex items-center gap-2"><span class="w-3 h-3 rounded-full ${(ROAST[r.level] || ROAST.unknown)[1]}"></span>${(ROAST[r.level] || ROAST.unknown)[0]}</span><span class="tabular-nums text-stone-500">${Math.round(r.pct)}%</span></div>`).join('')}</div>` : none}`)}
      ${cardC(`${h3('Favourite notes', 'cups')}
        ${notes.length ? `<div class="flex flex-wrap items-center gap-2 mt-5">${notes.map((n) => { const [bg, fg] = noteTone(n.note); return `<span class="rounded-full px-4 py-1.5 font-medium inline-flex items-center gap-2" style="background:${bg};color:${fg};font-size:${15 + n.cups / nmax * 9}px">${esc(cap1(n.note))}<span class="opacity-60 tabular-nums">${n.cups}</span></span>`; }).join('')}</div>` : none}`)}
      ${cardC(`${h3('Roasters', '% of cups')}
        ${roasters.length ? `<div class="flex h-5 rounded-full overflow-hidden mt-5">${roasters.map((r, i) => `<span style="width:${r.pct}%" class="${rc[i % rc.length]}"></span>`).join('')}</div>
        <div class="mt-4 flex flex-col gap-2">${roasters.map((r, i) => `<div class="flex items-center justify-between text-lg"><span class="flex items-center gap-2 min-w-0"><span class="w-3 h-3 rounded-full shrink-0 ${rc[i % rc.length]}"></span><span class="truncate">${esc(r.roaster)}</span></span><span class="tabular-nums text-stone-500">${Math.round(r.pct)}%</span></div>`).join('')}</div>` : none}`)}
    </div>
    ${cardC(`${h3('By the numbers')}
      <div class="grid grid-cols-4 gap-3 mt-5">
        ${fact(N.coffee_ground_g == null ? '–' : N.coffee_ground_g >= 1000 ? (Math.round(N.coffee_ground_g / 100) / 10) + ' kg' : N.coffee_ground_g + ' g', 'Coffee ground')}${fact(ratio(N.median_ratio_esp), 'Median espresso ratio')}${fact(ratio(N.median_ratio_fil), 'Median filter ratio')}${fact(N.avg_freezer_days == null ? '–' : Math.round(N.avg_freezer_days) + ' days', 'Average time in the freezer')}
        ${fact((N.odds_brewed_g || 0) + ' g', 'Odds and ends brewed')}${fact(N.zero_resets || 0, 'Grinder zero resets')}${fact(esc(N.top_tag || '–'), 'Most used feedback')}${fact(N.beans_tried || 0, 'Beans tried')}
      </div>`, 'mt-4 mb-6')}</div>`;
}
function dashView() {
  return page(`
    <div class="flex items-center justify-between h-20 gap-4">
      <div class="flex items-center gap-4">
        ${S.from === 'prefs' ? `<button class="${ghostIcon}" data-a="back" aria-label="Back">${icon('arrow-left', 'w-9 h-9')}</button>` : ''}
        <div class="w-96">${seg('dash-tab', [['stats', 'Stats'], ['beans', 'Beans']], S.dashTab)}</div>
      </div>
      <button class="${ghostIcon}" data-a="close" aria-label="Close">${icon('x', 'w-9 h-9')}</button>
    </div>
    ${S.dashTab === 'beans' ? manager() : statsBody()}`);
}

// ---------- Camera: Add beans and Scan ----------
let camStream = null;
async function camStart() {
  S.camErr = null;
  if (camStream) return;
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no camera');
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
  } catch (_) { S.camErr = 'The camera is not available'; camStream = null; }
}
function camStop() { if (camStream) camStream.getTracks().forEach((t) => t.stop()); camStream = null; }
function camAttach() { const v = document.getElementById('cam'); if (v && camStream && v.srcObject !== camStream) { v.srcObject = camStream; v.play().catch(() => {}); } }
function camCapture() {
  const v = document.getElementById('cam');
  if (!v || !v.videoWidth) return Promise.resolve(null);
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
}
function camBox(guide, msg) {
  return `<div class="relative aspect-[4/3] w-full rounded-3xl bg-stone-800 overflow-hidden" data-camera>
      <video id="cam" class="absolute inset-0 w-full h-full object-cover" playsinline muted autoplay></video>
      ${S.camErr ? `<div class="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white/80 text-2xl">${icon('camera-off', 'w-12 h-12')}${S.camErr}</div>` : `<div class="absolute ${guide} border-4 border-white/80 rounded-2xl"></div><div class="scanline absolute left-10 right-10 h-0.5 bg-brew-200"></div>`}
      ${msg ? `<div class="absolute inset-x-0 bottom-0 bg-stone-900/70 text-white text-xl py-3 text-center">${msg}</div>` : ''}
    </div>`;
}
function addView() {
  const A = S.ab;
  if (A.step === 'camera') {
    return shell(`<div class="${TWO} items-center" data-view="add-camera">
      <div>${camBox('top-[8%] bottom-[8%] left-1/2 -translate-x-1/2 aspect-[4/5]', A.busy ? 'Reading the bag' : '')}</div>
      <div class="flex flex-col gap-5">
        <h2 class="text-4xl font-semibold">Add beans</h2>
        <p class="text-2xl text-stone-500">Hold the new bag inside the frame, front label facing the camera.</p>
        <button class="${primary} w-full" data-a="ab-shoot" ${S.camErr || A.busy ? 'disabled' : ''}>${icon('camera', 'w-10 h-10')}Take photo</button>
        <button class="${oB} h-20 text-xl" data-a="ab-manual" ${A.busy ? 'disabled' : ''}>${icon('keyboard', 'w-7 h-7')}Skip the photo</button>
        <p class="text-lg text-stone-500 h-14">${visionOK() ? 'The details are read from the label. You check them next.' : 'Reading labels is not configured. You type the details next.'}</p>
      </div>
    </div>`, false);
  }
  const F = A.fields, sz = SIZE();
  const inp = (k, label, span, type = 'text') => `<label class="block text-left ${span ? 'col-span-2' : ''}"><span class="text-base text-stone-500">${label}</span><input data-field="${k}" type="${type}" class="mt-1 w-full h-14 rounded-2xl border border-stone-200 px-4 text-xl bg-white focus:outline-none focus:ring-2 focus:ring-brew-500" value="${esc(F[k] || '')}" autocomplete="off"></label>`;
  return shell(`<div class="${TWO} items-start" data-view="add-confirm">
    <div class="flex flex-col gap-4">
      <div class="flex items-center gap-5">
        <div class="w-32 shrink-0 ${A.image_url ? 'ring-2 ring-brew-500 rounded-2xl' : ''}">${art({ image_url: A.image_url, color: A.color || '#B5651D' })}</div>
        <div class="min-w-0"><h2 class="text-3xl font-semibold">Check the details</h2>
        <p class="text-lg mt-2 flex items-center gap-2 ${A.read ? 'text-brew-700' : 'text-stone-500'}">${A.read ? icon('sparkles', 'w-5 h-5') + 'Read from the bag' : A.image_url ? 'Photo framed. Type the details.' : 'No photo. Type the details.'}</p></div>
      </div>
      ${seg('ab-kind', [['frozen', 'Freezer bags'], ['shelf', 'Shelf pack']], A.kind)}
      ${A.kind === 'frozen'
        ? `<div class="grid grid-cols-2 gap-4">${stepper('ab', 'n18', `Espresso bags, ${sz.esp} g`, A.n18, '', 1)}${stepper('ab', 'n15', `Filter bags, ${sz.fil} g`, A.n15, '', 1)}</div>`
        : stepper('ab', 'grams', 'Grams in the pack', A.grams, 'g', 5)}
    </div>
    <div>
      <div class="grid grid-cols-2 gap-x-3 gap-y-2">
        ${inp('name', 'Name', true)}${inp('roaster', 'Roaster')}${inp('origin', 'Origin')}${inp('process', 'Process')}${inp('roast_date', 'Roast date', false, 'date')}${inp('notes', 'Notes, separated by commas', true)}${inp('shop_url', 'Shopee link', true, 'url')}
      </div>
      <button class="${primary} w-full mt-4" data-a="ab-save" ${S.busy ? 'disabled' : ''}>Add to stash</button>
    </div>
  </div>`, true);
}
function scanView() {
  const C = S.sc;
  if (C.mode === 'camera') {
    return shell(`<div class="${TWO} items-center" data-view="scan-camera">
      <div>${camBox('inset-x-[20%] inset-y-[30%]', C.busy ? 'Reading the code' : '')}</div>
      <div class="flex flex-col gap-5">
        <h2 class="text-4xl font-semibold">Scan a bag</h2>
        <p class="text-2xl text-stone-500">Show the handwritten code inside the frame.</p>
        <button class="${primary} w-full" data-a="sc-shoot" ${S.camErr || C.busy ? 'disabled' : ''}>${icon('scan-line', 'w-10 h-10')}Read the code</button>
        <button class="${oB} h-20 text-xl" data-a="sc-keypad">${icon('grid-3x3', 'w-7 h-7')}Type the code</button>
      </div>
    </div>`, false);
  }
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'open'];
  return shell(`<div class="${TWO} items-center" data-view="scan-keypad">
    <div class="flex flex-col gap-5 items-center text-center">
      <h2 class="text-4xl font-semibold">Type the code on the bag</h2>
      <p class="text-xl text-stone-500 h-8">${visionOK() ? '' : 'Reading codes by camera is not configured'}</p>
      <div class="w-full">${seg('kp-prefix', [['B', 'B, freezer'], ['S', 'S, shelf']], C.prefix)}</div>
      <div class="w-full h-32 rounded-3xl bg-white border border-stone-200 flex items-center justify-center text-7xl font-semibold tracking-widest tabular-nums" data-code>${C.prefix}${esc(C.digits) || '<span class="text-stone-300">00</span>'}</div>
    </div>
    <div class="grid grid-cols-3 gap-3">${keys.map((k) => k === 'del'
      ? `<button class="${oB} h-24 text-2xl" data-a="kp-del" aria-label="Delete">${icon('delete', 'w-9 h-9')}</button>`
      : k === 'open' ? `<button class="${pB} h-24 text-2xl" data-a="kp-open" ${C.digits ? '' : 'disabled'}>Open</button>`
      : `<button class="${oB} h-24 text-4xl font-semibold" data-a="kp" data-k="${k}">${k}</button>`).join('')}</div>
  </div>`, false);
}

// ---------- Voice ----------
let recorder = null, recStream = null, recChunks = [], recTimer = null;
async function recStart(forWhat) {
  try {
    recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const types = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
    const mime = types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
    recorder = new MediaRecorder(recStream, mime ? { mimeType: mime } : undefined);
    recChunks = []; recorder.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
    recorder.start(); S.rec = 'rec'; S.recFor = forWhat; render();
    recTimer = setTimeout(() => { if (S.rec === 'rec') voiceTap(forWhat); }, 30000);
  } catch (_) { S.rec = null; S.recFor = null; toast('The microphone is not available'); render(); }
}
function recStop() {
  clearTimeout(recTimer);
  return new Promise((res) => {
    if (!recorder) return res(null);
    const type = recorder.mimeType || 'audio/mp4';
    recorder.onstop = () => { recStream.getTracks().forEach((t) => t.stop()); recStream = null; recorder = null; res(new Blob(recChunks, { type })); };
    recorder.stop();
  });
}
async function transcribe(blob) {
  const fd = new FormData(); const ext = /mp4|m4a|aac/.test(blob.type) ? 'm4a' : 'webm';
  fd.append('audio', blob, 'note.' + ext);
  return (await api('POST', '/ai/transcribe', fd)).text || '';
}
async function voiceTap(forWhat) {
  if (!voiceOK()) return;
  if (S.rec === 'busy') return;
  if (!S.rec) return recStart(forWhat);
  const blob = await recStop(); S.rec = 'busy'; render();
  try {
    const text = await transcribe(blob);
    if (forWhat === 'log') await applyBrewText(text);
    else if (forWhat === 'odds') await applyJarText(text);
    else if (forWhat === 'recipe') await applyRecipeText(text);
  } catch (e) { toast(e.message); }
  S.rec = null; S.recFor = null; render();
}
async function applyBrewText(text) {
  S.heard = text; const L = S.log;
  const p = await POST('/ai/parse-brew', { text, method: S.method, current: { grind: L.grind, dose: L.dose, yield_g: L.yield, time_s: L.time, next_grind: L.next } });
  const filled = [];
  const set = (k, v) => { if (v != null) { L[k] = v; filled.push(k); } };
  set('grind', p.grind); set('yield', p.yield_g); set('time', p.time_s); if (p.dose != null) L.dose = p.dose;
  if (p.next_grind != null) set('next', p.next_grind); else if (p.grind != null) L.next = p.grind;
  if (p.tags && p.tags.length) L.tags = p.tags.filter((t) => TASTES.includes(t));
  if (p.dialled != null) L.dialled = !!p.dialled;
  L.transcript = text; S.filled = filled;
}
async function applyJarText(text) {
  const p = await POST('/ai/parse-jar', { text });
  const all = beans(); const want = (p.bean_code || '').toUpperCase(), nm = (p.bean_name || '').toLowerCase();
  const b = all.find((x) => want && x.code === want) || all.find((x) => nm && x.name.toLowerCase().includes(nm)) || all.find((x) => nm && nm.includes(x.name.toLowerCase().split(' ')[0]));
  if (!b || !p.grams) { toast(`Heard “${text}” but could not match a bean`); return; }
  await POST('/jar/items', { bean_id: b.id, grams: p.grams }); await refresh();
  toast(`Added ${p.grams} g of ${b.name}`);
}
async function applyRecipeText(text) {
  const p = await POST('/ai/parse-recipe', { text }); const d = S.draft;
  if (p.grind != null) d.grind = p.grind; if (p.dose != null) d.dose = p.dose; if (p.temp_c != null) d.temp = p.temp_c;
  if (p.yield_g != null) d.yield = p.yield_g;
  if (p.steps && p.steps.length && S.method === 'fil') { d.steps = p.steps.map((s) => ({ at: s.at || 0, total: s.total == null ? null : s.total, valve: s.valve || null, label: s.label || 'Pour' })).sort((a, b) => a.at - b.at); S.stepSel = 0; fixSteps(); }
  toast('Recipe filled from your note');
}

// ---------- render ----------
function flipRects() { const m = {}; app.querySelectorAll('[data-flip]').forEach((el) => { m[el.dataset.flip] = el.getBoundingClientRect(); }); return m; }
function flipPlay(before, skip) {
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  app.querySelectorAll('[data-flip]').forEach((el) => {
    const k = el.dataset.flip; if (k === skip) return; const r0 = before[k];
    if (!r0) { if (Object.keys(before).length) el.classList.add('popin'); return; }
    const r1 = el.getBoundingClientRect(), dx = r0.left - r1.left, dy = r0.top - r1.top;
    if (!dx && !dy) return;
    el.style.transition = 'none'; el.style.transform = `translate(${dx}px,${dy}px)`; el.getBoundingClientRect();
    requestAnimationFrame(() => { el.style.transition = 'transform 280ms cubic-bezier(.2,.8,.2,1)'; el.style.transform = ''; });
  });
}
const VIEWS = { pick, recipe: recipeView, log: logView, freeze: freezeView, done: doneView, odds: oddsView, 'odds-add': oddsAdd, qr: qrView, hidden: hiddenView, prefs: prefsView, 'rem-add': remAddView, grinder: grinderView, dash: dashView, add: addView, scan: scanView };
function render() {
  if (!D) return;
  const before = S.view === 'home' ? flipRects() : {};
  let html = home();
  const v = VIEWS[S.view]; if (v) html += v();
  // Keep the live camera <video> across renders so it never blanks or reloads.
  const oldCam = camStream ? document.getElementById('cam') : null;
  app.innerHTML = html;
  const newCam = oldCam && document.getElementById('cam');
  if (newCam) newCam.replaceWith(oldCam);
  if (window.lucide) lucide.createIcons();
  if (S.view === 'home') flipPlay(before);
  camAttach();
}

function reset() {
  camStop();
  if (S.rec === 'rec') recStop();
  Object.assign(S, { view: 'home', draft: null, editing: null, bean: null, method: null, log: null, heard: '', filled: [], rec: null, recFor: null, fz: null, add: null, ab: null, sc: null, done: null, qr: null, from: null, camErr: null, busy: false });
  render();
}
function newLog() {
  const r = recipeOf();
  S.log = { grind: r.grind, dose: r.dose, yield: r.yield_g, time: r.time_s, next: r.grind, tags: [], transcript: '', dialled: false };
  S.heard = ''; S.filled = []; S.view = 'log';
}
function draftFrom(r) {
  return { grind: r.grind, dose: r.dose, yield: r.yield_g, time: r.time_s, temp: r.temp_c, pour_mode: r.pour_mode || 'total', dialled: r.dialled,
    steps: (r.steps || []).map((s) => ({ at: s.at, total: s.total == null ? null : s.total, valve: s.valve || null, label: s.label || 'Pour' })) };
}
async function openPick(b) { S.bean = b; S.view = 'pick'; }
async function loadAll() { S.all = await GET('/beans?filter=all'); }
async function loadHidden() { S.hiddenN = (await GET('/beans?filter=hidden')).length; }
function beanOf(res) { return res && (res.bean || res); }

// debounced settings and reminder writes
let cfgPend = {}, cfgT = null, remT = {};
function saveCfg(patch) {
  Object.assign(cfgPend, patch); clearTimeout(cfgT);
  cfgT = setTimeout(async () => { const p = cfgPend; cfgPend = {}; try { await PATCH('/settings', p); await refresh(); } catch (e) { toast(e.message); } }, 500);
}
function saveRem(r) {
  clearTimeout(remT[r.id]);
  remT[r.id] = setTimeout(async () => { try { const x = await PATCH('/reminders/' + r.id, { every_days: r.every_days }); Object.assign(r, x || {}); await refresh(); render(); } catch (e) { toast(e.message); } }, 500);
}

// ---------- actions ----------
async function act(a, el) {
  const id = el.dataset.id;
  switch (a) {
    case 'noop': return false;
    case 'open': if (S.arrange || S.justLong) { S.justLong = false; return false; } await openPick(findBean(id)); break;
    case 'hide': await PATCH('/beans/' + id, { hidden: true }); await refresh(); await loadHidden(); toast('Hidden. Bring it back from Hidden beans'); break;
    case 'hidden': await loadAll(); S.view = 'hidden'; break;
    case 'unhide': await PATCH('/beans/' + id, { hidden: false }); await refresh(); await loadAll(); await loadHidden(); break;
    case 'arrange-done': S.arrange = false; S.justLong = false; break;
    case 'reorder': S.reorder = !S.reorder; break;
    case 'qr': { const b = findBean(id); if (!b.shop_url) { toast('No Shopee link for ' + b.name + '. Add one in the bean details'); return false; } S.qr = b; S.view = 'qr'; POST('/beans/' + id + '/reorder-opened').then(refresh).catch(() => {}); break; }
    case 'quick-toggle': S.quick = !quickOn(); break;
    case 'full': S.quick = false; break;
    case 'close': if (S.view === 'qr') { S.view = 'home'; S.qr = null; break; } reset(); return false;
    case 'back':
      if (S.draft) { S.draft = null; S.editing = null; break; }
      if ((S.view === 'grinder' || S.view === 'dash') && S.from === 'prefs') { S.view = 'prefs'; S.from = null; await loadAll(); break; }
      if (S.view === 'rem-add') { S.view = 'prefs'; break; }
      if (S.view === 'add' && S.ab.step === 'confirm') { S.ab.step = 'camera'; await camStart(); break; }
      if (S.view === 'freeze') S.view = 'pick';
      else if (S.view === 'log') S.view = 'recipe';
      else if (S.view === 'odds-add') { S.view = 'odds'; S.add = null; }
      else S.view = S.bean && S.bean.odds ? 'odds' : 'pick';
      break;
    case 'method': S.method = el.dataset.m; S.view = 'recipe'; break;
    case 'pull': newLog(); break;
    case 'log-now': S.method = S.bean.usual_method || 'esp'; newLog(); break;
    case 'used-one': {
      const b = S.bean, m = b.usual_method || 'esp';
      S.busy = true; const res = await POST('/brews', { bean_id: b.id, method: m, source: 'quick' });
      await refresh(); reset();
      undoToast(res.message || ('Logged ' + b.name), async () => { await POST('/brews/' + res.brew.id + '/undo'); await refresh(); toast('Undone'); });
      return false;
    }
    case 'rec-edit': S.draft = draftFrom(recipeOf()); S.stepSel = 0; S.editing = null; break;
    case 'rec-cancel': S.draft = null; S.editing = null; break;
    case 'rec-save': {
      const d = S.draft; const steps = (d.steps || []).slice().sort((x, y) => x.at - y.at).map((s) => ({ at: s.at, total: s.total == null ? null : s.total, valve: s.valve || null, label: s.label || 'Pour' }));
      const body = { grind: d.grind, dose: d.dose, yield_g: d.yield, time_s: d.time, temp_c: d.temp, steps: S.method === 'fil' ? steps : [], pour_mode: d.pour_mode || 'total', dialled: !!d.dialled };
      const r = await PUT('/beans/' + (S.bean.odds ? 'jar' : S.bean.id) + '/recipes/' + S.method, body);
      await refresh();
      if (S.bean.odds) S.bean = jarBean(); else S.bean = findBean(S.bean.id) || S.bean;
      if (r && r.method && S.bean.recipes) S.bean.recipes[S.method] = r.recipe || r;
      S.draft = null; S.editing = null; render(); toast('Recipe saved'); return false;
    }
    case 'rec-dictate': await voiceTap('recipe'); return false;
    case 'st-add': { const st = S.draft.steps, last = st[st.length - 1]; st.push({ at: (last ? last.at : 0) + 30, total: null, valve: null, label: 'Pour' }); S.stepSel = st.length - 1; break; }
    case 'pour-mode': S.draft.pour_mode = el.dataset.v; S.editing = null; break;
    case 'st-sel': S.stepSel = +el.dataset.i; S.editing = null; break;
    case 'st-del': S.draft.steps.splice(+el.dataset.i, 1); S.stepSel = Math.max(0, (S.stepSel || 0) - 1); fixSteps(); break;
    case 'st-pour': { const st = S.draft.steps, i = +el.dataset.i; const prev = st.slice(0, i).filter((x) => x.total != null).pop(); st[i].total = (prev ? prev.total : 0) + 50; fixSteps(); break; }
    case 'st-valve': S.draft.steps[S.stepSel || 0].valve = el.dataset.v || null; break;
    case 'st-label': S.draft.steps[S.stepSel || 0].label = el.dataset.v; break;
    case 'step': { const o = el.dataset.o, k = el.dataset.k; setVal(o, k, getVal(o, k) + (+el.dataset.d)); break; }
    case 'tag': { const t = el.dataset.t, T = S.log.tags; S.log.tags = T.includes(t) ? T.filter((x) => x !== t) : T.concat(t); break; }
    case 'dialled': S.log.dialled = !S.log.dialled; break;
    case 'voice': await voiceTap('log'); return false;
    case 'save': case 'save-skip': {
      const b = S.bean, L = S.log; S.busy = true; render();
      const body = { method: S.method, grind: L.grind, dose: L.dose, yield_g: L.yield, time_s: L.time, temp_c: recipeOf().temp_c, tags: a === 'save-skip' ? [] : L.tags, transcript: L.transcript || null, next_grind: L.next, dialled: !!L.dialled, source: b.odds ? 'jar' : 'log' };
      if (b.odds) body.jar = true; else body.bean_id = b.id;
      const res = await POST('/brews', body);
      await refresh(); reset(); toast(res.message || 'Saved'); return false;
    }
    case 'freeze': { const g = S.bean.shelf_grams || 0; await loadAll(); S.fz = { grams: g, n18: Math.floor(g / SIZE().esp), n15: 0, toJar: true, ...freezePreview(S.all) }; S.view = 'freeze'; break; }
    case 'fz-jar': S.fz.toJar = !S.fz.toJar; break;
    case 'fz-save': {
      const z = S.fz; S.busy = true; render();
      const res = await POST('/beans/' + S.bean.id + '/freeze', { grams: z.grams, n18: z.n18, n15: z.n15, leftovers_to_jar: !!z.toJar });
      await refresh(); const nb = beanOf(res);
      S.busy = false; S.done = { title: `${nb.name || S.bean.name} is in the freezer`, code: res.write_code || nb.code, section: res.section || nb.section, bean: nb }; S.view = 'done'; break;
    }
    case 'odds': S.bean = jarBean(); S.view = 'odds'; break;
    case 'odds-brew': S.bean = jarBean(); S.method = el.dataset.m; S.view = 'recipe'; break;
    case 'odds-pick': S.add = { id: null, g: 10 }; S.view = 'odds-add'; break;
    case 'odds-bean': S.add.id = id; break;
    case 'odds-quickg': S.add.g = +el.dataset.g; break;
    case 'odds-addsave': {
      const b = findBean(S.add.id), g = S.add.g; S.busy = true;
      await POST('/jar/items', { bean_id: b.id, grams: g }); await refresh();
      S.busy = false; S.add = null; S.bean = jarBean(); S.view = 'odds'; render(); toast(`Added ${g} g of ${b.name}`); return false;
    }
    case 'odds-voice': await voiceTap('odds'); return false;
    case 'jar-new': { const n = D.jar.number, g = D.jar.grams; await POST('/jar/new'); await refresh(); S.bean = jarBean(); toast(`Jar ${n} binned (${g} g). Jar ${D.jar ? D.jar.number : n + 1} started`); break; }
    case 'prefs': S.cfg = Object.assign({}, D.settings); S.rems = await GET('/reminders'); await loadAll(); S.view = 'prefs'; break;
    case 'grinder': S.zeroDraft = +(D.settings.zero_point || 0); S.from = S.view === 'prefs' ? 'prefs' : null; S.view = 'grinder'; break;
    case 'zero-save': {
      const z0 = +(D.settings.zero_point || 0), diff = S.zeroDraft - z0; S.busy = true;
      await POST('/settings/zero', { value: S.zeroDraft }); await refresh(); const back = S.from === 'prefs';
      reset(); if (back) { S.cfg = Object.assign({}, D.settings); S.rems = await GET('/reminders'); await loadAll(); S.view = 'prefs'; render(); }
      toast(`Zero saved. Grind numbers moved ${diff > 0 ? '+' : ''}${diff}`); return false;
    }
    case 'manage': await loadAll(); S.view = 'dash'; S.dashTab = 'beans'; S.beanFilter = 'all'; S.from = 'prefs'; break;
    case 'dash': S.view = 'dash'; S.from = null; S.stats = null; render(); [S.stats] = await Promise.all([GET('/stats'), loadAll()]); break;
    case 'dash-tab': S.dashTab = el.dataset.v; if (S.dashTab === 'stats' && !S.stats) S.stats = await GET('/stats'); if (!S.all) await loadAll(); break;
    case 'bm-filter': S.beanFilter = el.dataset.v; break;
    case 'bm-home': { const b = S.all.find((x) => String(x.id) === id); const patch = { hidden: !b.hidden }; if (b.hidden && b.empty && !isShelf(b)) patch.keep_empty = true; await PATCH('/beans/' + id, patch); await loadAll(); await refresh(); await loadHidden(); break; }
    case 'bm-keep': { const b = S.all.find((x) => String(x.id) === id); await PATCH('/beans/' + id, { keep_empty: !b.keep_empty }); await loadAll(); await refresh(); break; }
    case 'rem-done': {
      const r = await POST('/reminders/' + id + '/done'); await refresh();
      if (S.view === 'prefs') S.rems = await GET('/reminders');
      const key = (r && r.key) || ''; const name = (r && r.name) || 'Reminder';
      if (key === 'clean') { S.zeroDraft = +(D.settings.zero_point || 0); S.from = S.view === 'prefs' ? 'prefs' : null; S.view = 'grinder'; render(); toast('Grinder cleaned. Check the zero point'); return false; }
      render(); toast(`${name} done. Next in ${r ? r.every_days : ''} days`); return false;
    }
    case 'rem-later': await POST('/reminders/' + id + '/snooze'); await refresh(); render(); toast('Reminding you tomorrow'); return false;
    case 'rem-del': await DEL('/reminders/' + id); S.rems = await GET('/reminders'); await refresh(); break;
    case 'rem-add': S.view = 'rem-add'; break;
    case 'rem-pick': await POST('/reminders', { name: el.dataset.n, icon: el.dataset.ic, every_days: +el.dataset.d }); S.rems = await GET('/reminders'); await refresh(); S.view = 'prefs'; break;
    case 'add':
      S.ab = { step: 'camera', fields: {}, kind: 'frozen', n18: 6, n15: 0, grams: 250, token: null, image_url: null, color: null, read: false, busy: false };
      S.view = 'add'; render(); await camStart(); break;
    case 'ab-shoot': {
      const A = S.ab; A.busy = true; render();
      const blob = await camCapture();
      if (!blob) { A.busy = false; toast('No picture yet. Try again'); break; }
      const fd = new FormData(); fd.append('photo', blob, 'bag.jpg');
      try {
        const img = await api('POST', '/images', fd); A.token = img.token; A.image_url = img.url; A.color = img.color;
        if (visionOK()) {
          try { const f = await POST('/ai/read-bag', { token: img.token }); const F = A.fields;
            ['name', 'roaster', 'origin', 'process', 'roast_date', 'shop_url'].forEach((k) => { if (f[k]) F[k] = f[k]; });
            if (f.notes) F.notes = Array.isArray(f.notes) ? f.notes.join(', ') : f.notes; A.read = true;
          } catch (e) { toast('Could not read the label. Type the details'); }
        }
      } catch (e) { toast(e.message); }
      camStop(); A.busy = false; A.step = 'confirm'; break;
    }
    case 'ab-manual': camStop(); S.ab.step = 'confirm'; break;
    case 'ab-kind': S.ab.kind = el.dataset.v; break;
    case 'ab-save': {
      const A = S.ab, F = A.fields;
      if (!(F.name || '').trim()) { toast('Give the beans a name'); const n = app.querySelector('[data-field=name]'); if (n) n.focus(); return false; }
      const body = { name: F.name.trim(), roaster: (F.roaster || '').trim() || null, origin: (F.origin || '').trim() || null, process: (F.process || '').trim() || null, roast_date: F.roast_date || null,
        notes: (F.notes || '').split(',').map((x) => x.trim()).filter(Boolean), shop_url: (F.shop_url || '').trim() || null, kind: A.kind };
      if (A.kind === 'frozen') body.stock = { [String(SIZE().esp)]: A.n18, [String(SIZE().fil)]: A.n15 }; else body.shelf_grams = A.grams;
      if (A.token) body.image_token = A.token;
      S.busy = true; render();
      const res = await POST('/beans', body); await refresh();
      const nb = beanOf(res); S.busy = false;
      S.done = A.kind === 'frozen'
        ? { title: `${nb.name} added`, code: res.write_code || nb.code, section: res.section || nb.section, bean: nb }
        : { title: `${nb.name} added`, sub: `On the shelf as ${res.write_code || nb.code}`, bean: nb };
      S.ab = null; S.view = 'done'; break;
    }
    case 'scan':
      S.sc = { mode: visionOK() ? 'camera' : 'keypad', prefix: 'B', digits: '', busy: false }; S.view = 'scan';
      if (S.sc.mode === 'camera') { render(); await camStart(); }
      break;
    case 'sc-keypad': camStop(); S.sc.mode = 'keypad'; break;
    case 'sc-shoot': {
      const C = S.sc; C.busy = true; render(); const blob = await camCapture();
      try {
        if (!blob) throw new Error('No picture yet. Try again');
        const fd = new FormData(); fd.append('photo', blob, 'code.jpg');
        const r = await api('POST', '/ai/read-code', fd);
        const b = await GET('/beans/by-code/' + encodeURIComponent(r.code));
        camStop(); toast(`Found ${b.code}, ${b.name}`); await openPick(beanOf(b));
      } catch (e) { C.busy = false; toast(e.status === 404 ? 'No bean with that code' : e.message); }
      break;
    }
    case 'kp-prefix': S.sc.prefix = el.dataset.v; break;
    case 'kp': if (S.sc.digits.length < 3) S.sc.digits += el.dataset.k; break;
    case 'kp-del': S.sc.digits = S.sc.digits.slice(0, -1); break;
    case 'kp-open': {
      const code = S.sc.prefix + S.sc.digits.padStart(2, '0');
      try { const b = await GET('/beans/by-code/' + code); await openPick(beanOf(b)); }
      catch (e) { toast(e.status === 404 ? `No bean with code ${code}` : e.message); }
      break;
    }
    default: return false;
  }
  render();
  return true;
}
app.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-a]'); if (!el || el.disabled) return;
  try { await act(el.dataset.a, el); }
  catch (err) { S.busy = false; toast(err.message || 'Something went wrong'); render(); }
});
app.addEventListener('input', (e) => { const f = e.target.dataset && e.target.dataset.field; if (f && S.ab) S.ab.fields[f] = e.target.value; });

// ---------- Arrange: press and hold lifts a card ----------
let lp = null, dg = null, lastPt = { x: 0, y: 0 };
function startDrag(el, x, y) {
  const r = el.getBoundingClientRect(), g = el.cloneNode(true);
  g.classList.add('ghost'); g.removeAttribute('data-flip'); g.removeAttribute('data-card');
  g.querySelectorAll('.wiggle').forEach((n) => n.classList.remove('wiggle'));
  Object.assign(g.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', transform: 'scale(1.06) rotate(1.5deg)' });
  document.body.appendChild(g); el.classList.add('ph');
  dg = { id: el.dataset.id, el, g, ox: x - r.left, oy: y - r.top, last: null, moved: false };
}
function moveDrag(x, y) {
  dg.g.style.left = (x - dg.ox) + 'px'; dg.g.style.top = (y - dg.oy) + 'px';
  if (!document.elementFromPoint) return;
  const t = document.elementFromPoint(x, y), c = t && t.closest('[data-card]');
  if (!c || c === dg.el) { dg.last = null; return; }
  if (dg.last === c.dataset.id) return; dg.last = c.dataset.id;
  const L = D.beans, from = L.findIndex((b) => String(b.id) === dg.id), to = L.findIndex((b) => String(b.id) === c.dataset.id);
  const before = flipRects();
  const [m] = L.splice(from, 1); L.splice(to, 0, m); dg.moved = true;
  c.parentNode.insertBefore(dg.el, from < to ? c.nextSibling : c);
  flipPlay(before, dg.id);
}
function endDrag() {
  const d = dg; dg = null; const r = d.el.getBoundingClientRect();
  d.g.style.transition = 'left 200ms ease, top 200ms ease, transform 200ms ease';
  Object.assign(d.g.style, { left: r.left + 'px', top: r.top + 'px', transform: 'none' });
  setTimeout(() => { d.g.remove(); d.el.classList.remove('ph'); }, 210);
  if (d.moved) POST('/beans/order', { ids: D.beans.map((b) => b.id) }).catch((e) => toast(e.message));
}
app.addEventListener('pointerdown', (e) => {
  S.justLong = false; lastPt = { x: e.clientX, y: e.clientY };
  const c = e.target.closest('[data-card]'); if (!c || S.reorder || S.view !== 'home' || e.target.closest('[data-a=hide]')) return;
  if (S.arrange) { startDrag(c, e.clientX, e.clientY); return; }
  lp = { x: e.clientX, y: e.clientY, t: setTimeout(() => {
    lp = null; S.arrange = true; S.justLong = true; if (navigator.vibrate) navigator.vibrate(15); render();
    loadHidden().then(() => { if (S.arrange) render(); }).catch(() => {});
    const el = app.querySelector(`[data-card][data-id="${c.dataset.id}"]`); if (el) startDrag(el, lastPt.x, lastPt.y);
  }, 450) };
});
app.addEventListener('pointermove', (e) => {
  lastPt = { x: e.clientX, y: e.clientY };
  if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 12) { clearTimeout(lp.t); lp = null; }
  if (dg) moveDrag(e.clientX, e.clientY);
});
const endLp = () => { if (lp) { clearTimeout(lp.t); lp = null; } if (dg) endDrag(); };
app.addEventListener('pointerup', endLp); app.addEventListener('pointercancel', endLp);
document.addEventListener('touchmove', (e) => { if (dg || lp || scrub) e.preventDefault(); }, { passive: false });

// ---------- Ruler: press a number, a ruler pops up, drag left or right ----------
const TICK = 30;
let scrub = null;
function drawRuler() {
  const { start, step, dx, box } = scrub; const pos = start - dx / TICK * step, cur = Math.round(pos / step) * step, frac = (pos - cur) / step;
  let ticks = '';
  for (let i = -9; i <= 9; i++) {
    const v = cur + i * step, x = (i - frac) * TICK, big = v % (step * 5) === 0, c = i === 0;
    ticks += `<div class="absolute bottom-0 flex flex-col items-center" style="left:calc(50% + ${x}px);transform:translateX(-50%)"><span class="tabular-nums ${c ? 'text-4xl font-semibold text-stone-900' : 'text-lg text-stone-400'}" style="opacity:${Math.max(0, 1 - Math.abs(i - frac) / 7)}">${c || big ? fmtVal(scrub.o, scrub.k, v) : ''}</span><span class="w-0.5 mt-1 ${c ? 'h-6 bg-brew-600' : big ? 'h-5 bg-stone-400' : 'h-3 bg-stone-300'}"></span></div>`;
  }
  box.innerHTML = `<div class="absolute inset-y-3 left-1/2 w-1 -translate-x-1/2 rounded-full bg-brew-600/15"></div>${ticks}`;
  if (cur !== scrub.cur) { scrub.cur = cur; if (navigator.vibrate) navigator.vibrate(5); }
}
app.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('[data-scrub]'); if (!el) return;
  if (S.editing) return; e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (_) { /* older Safari */ }
  const holder = el.closest('.relative');
  const box = document.createElement('div');
  box.className = 'absolute -inset-x-3 -top-4 h-32 z-30 rounded-3xl bg-white shadow-2xl ring-2 ring-brew-500 overflow-hidden pointer-events-none transition-transform duration-150 scale-95';
  box.dataset.ruler = '';
  holder.appendChild(box); requestAnimationFrame(() => box.classList.replace('scale-95', 'scale-105'));
  scrub = { el, box, o: el.dataset.o, k: el.dataset.k, step: +el.dataset.step, start: getVal(el.dataset.o, el.dataset.k), x: e.clientX, dx: 0, cur: null };
  drawRuler();
});
app.addEventListener('pointermove', (e) => { if (!scrub) return; scrub.dx = e.clientX - scrub.x; drawRuler(); });
const endScrub = () => {
  if (!scrub) return; const { o, k, cur, box, dx } = scrub; scrub = null; box.classList.replace('scale-105', 'scale-95'); box.style.opacity = '0';
  if (Math.abs(dx) < 8) { box.remove(); S.editing = { o, k }; render(); const inp = app.querySelector('[data-edit]'); if (inp) { inp.focus(); inp.select(); } return; }
  setTimeout(() => { setVal(o, k, cur); render(); }, 120);
};
function commitEdit(inp) {
  if (!S.editing) return; const raw = inp.value.trim(); const m = raw.match(/^(\d+):(\d{1,2})$/);
  const v = m ? (+m[1]) * 60 + (+m[2]) : parseFloat(raw); S.editing = null;
  if (!isNaN(v)) setVal(inp.dataset.o, inp.dataset.k, v); render();
}
app.addEventListener('keydown', (e) => { if (e.target.matches('[data-edit]') && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); if (e.key === 'Escape') { S.editing = null; render(); } else commitEdit(e.target); } });
app.addEventListener('focusout', (e) => { if (e.target.matches('[data-edit]')) commitEdit(e.target); });
app.addEventListener('pointerup', endScrub); app.addEventListener('pointercancel', endScrub);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.view !== 'home' && !S.editing) reset(); });

// ---------- start ----------
async function boot() {
  try { await Promise.all([refresh(), refreshHealth()]); render(); }
  catch (e) { app.innerHTML = `<div class="h-full flex flex-col items-center justify-center gap-4 text-center"><p class="text-3xl font-semibold">Cannot reach the kiosk server</p><p class="text-xl text-stone-500">${esc(e.message)}</p><button class="${primary}" onclick="location.reload()">Try again</button></div>`; }
}
setInterval(async () => {
  if (S.view !== 'home' || S.arrange || dg || lp || scrub) return;
  try { await refresh(); render(); } catch (_) { /* offline: keep the last state */ }
}, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.view === 'home') refresh().then(render).catch(() => {}); });
boot();
})();
