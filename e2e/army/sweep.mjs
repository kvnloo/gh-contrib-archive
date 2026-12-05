#!/usr/bin/env node
// Deterministic tester-army lane: one site x one viewport. Crawls the site from its seeds, and on every page
// records console errors, page errors, failed requests, horizontal overflow, small touch targets, page weight,
// blank framebuffers and no-op controls (a click that changes nothing). Then runs the spec journeys for the site.
// No model takes part in any verdict. Usage:
//   node sweep.mjs --site gh-contrib-archive --viewport phone --out runs/x [--base URL] [--max-pages N]
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';
import { journeys } from './journeys.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]]] : a), []));
const cfg = JSON.parse(fs.readFileSync(new URL('./sites.json', import.meta.url)));
const site = { ...cfg.sites[args.site] };
if (!site.base) throw new Error('unknown site ' + args.site);
if (args.base) { site.base = args.base; site.scope = args.base; }
const vpName = args.viewport;
const vp = cfg.viewports[vpName];
const out = path.resolve(args.out);
const maxPages = +(args['max-pages'] || site.max_pages || 40);
fs.mkdirSync(path.join(out, 'shots'), { recursive: true });

const findings = [];
const pages = [];
const add = (f) => findings.push({ site: args.site, viewport: vpName, ...f });
const slug = (u) => (u.replace(site.scope, '').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'root').slice(0, 80);
const inScope = (u) => u.startsWith(site.scope) && !/\.(png|jpe?g|gif|webp|svg|ico|woff2?|css|js|json|db|zip|mp4|webm)(\?|$)/i.test(u);
const norm = (u) => { const x = new URL(u); x.hash = ''; return x.href; };

function lumaStdev(buf) {
  const png = PNG.sync.read(buf);
  let n = 0, s = 0, s2 = 0;
  for (let i = 0; i < png.data.length; i += 4 * 37) { // sample every 37th pixel
    const l = 0.2126 * png.data[i] + 0.7152 * png.data[i + 1] + 0.0722 * png.data[i + 2];
    n++; s += l; s2 += l * l;
  }
  const m = s / n;
  return Math.sqrt(Math.max(0, s2 / n - m * m));
}

const INIT = () => {
  window.__mut = 0;
  new MutationObserver((l) => { window.__mut += l.length; }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
};

async function probePage(page) {
  return page.evaluate(({ phone, layoutWidth }) => {
    // The configured device width, not innerWidth: a phone browser zooms out to fit wide content, so innerWidth grows with it.
    const vw = layoutWidth;
    const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
    const desc = (el) => (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + ' "' + (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40) + '"');
    const overflowPx = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;
    const wide = [];
    if (overflowPx > 1) {
      for (const el of document.body.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.right > vw + 1 && r.width > 0 && vis(el)) wide.push([r.right, desc(el)]);
      }
      wide.sort((a, b) => b[0] - a[0]);
    }
    const small = [];
    if (phone) {
      for (const el of document.querySelectorAll('a[href],button,[role=button],[role=tab],input,select,summary')) {
        if (!vis(el)) continue;
        const r = el.getBoundingClientRect();
        const inline = el.tagName === 'A' && el.closest('p,li,td') && r.height >= 16;
        if (!inline && (r.width < 24 || r.height < 24)) small.push(desc(el) + ` ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    const res = performance.getEntriesByType('resource');
    const nav = performance.getEntriesByType('navigation')[0];
    const bytes = res.reduce((a, r) => a + (r.transferSize || r.encodedBodySize || 0), 0) + (nav ? nav.transferSize || nav.encodedBodySize || 0 : 0);
    return {
      title: document.title, lang: document.documentElement.lang,
      viewportMeta: !!document.querySelector('meta[name=viewport]'),
      overflowPx, wide: wide.slice(0, 5).map((w) => w[1]),
      small: small.slice(0, 12), smallCount: small.length,
      imgsNoAlt: [...document.images].filter((i) => !i.hasAttribute('alt')).length,
      textLen: (document.body.innerText || '').trim().length,
      canvases: [...document.querySelectorAll('canvas')].filter(vis).map((c) => `${c.width}x${c.height}`),
      links: [...document.querySelectorAll('a[href]')].map((a) => a.href),
      bytes, loadMs: nav ? Math.round(nav.loadEventEnd || nav.duration) : null,
    };
  }, { phone: !!vp.isMobile && vp.width < 500, layoutWidth: vp.width });
}

async function clickSweep(page, url) {
  const handles = await page.$$('button,[role=button],[role=tab],summary,a[href^="#"],[onclick]');
  let tried = 0;
  for (const h of handles) {
    if (tried >= 30) break;
    try {
      if (!(await h.isVisible())) continue;
      const label = (await h.evaluate((el) => (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.tagName).trim().slice(0, 50))) || '?';
      tried++;
      const before = await page.evaluate(() => ({ m: window.__mut, u: location.href, s: scrollY }));
      await h.click({ timeout: 3000, trial: false });
      await page.waitForTimeout(700);
      const after = await page.evaluate(() => ({ m: window.__mut, u: location.href, s: scrollY }));
      if (after.m === before.m && after.u === before.u && after.s === before.s) {
        add({ severity: 'warn', check: 'no-op-control', url, detail: `click on "${label}" changed nothing (no DOM mutation, URL or scroll)` });
      }
      if (norm(after.u) !== norm(url)) { await page.goto(url, { waitUntil: 'load', timeout: 60000 }); break; }
    } catch (e) {
      if (!/not visible|detached|intercepts pointer|Timeout/i.test(String(e))) add({ severity: 'info', check: 'click-error', url, detail: String(e).slice(0, 200) });
    }
  }
  return tried;
}

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: vp.deviceScaleFactor, userAgent: vp.userAgent });
await ctx.addInitScript(INIT);
const queue = site.seeds.map((s) => new URL(s, site.base).href);
const seen = new Set();
const started = Date.now();

while (queue.length && pages.length < maxPages) {
  const url = norm(queue.shift());
  if (seen.has(url)) continue;
  seen.add(url);
  const page = await ctx.newPage();
  const cons = [], perr = [], bad = [];
  page.on('console', (m) => { if (m.type() === 'error') cons.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => perr.push(String(e).slice(0, 300)));
  page.on('requestfailed', (r) => bad.push(`${r.failure()?.errorText} ${r.url().slice(0, 200)}`));
  page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(0, 200)}`); });
  let netBytes = 0;
  page.on('requestfinished', async (r) => { try { const s = await r.sizes(); netBytes += s.responseBodySize + s.responseHeadersSize; } catch { /* ignore */ } });
  const rec = { url, slug: slug(url) };
  try {
    const resp = await page.goto(url, { waitUntil: 'load', timeout: 60000 });
    rec.status = resp ? resp.status() : null;
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const ctype = resp ? (resp.headers()['content-type'] || '') : '';
    rec.ctype = ctype;
    if (rec.status >= 400) add({ severity: 'error', check: 'http-status', url, detail: `HTTP ${rec.status}` });
    if (!ctype.includes('html')) { pages.push(rec); await page.close(); continue; }
    Object.assign(rec, await probePage(page));
    const shot = await page.screenshot({ type: 'png' });
    fs.writeFileSync(path.join(out, 'shots', `${rec.slug}.png`), shot);
    rec.lumaStdev = +lumaStdev(shot).toFixed(2);
    const full = await page.screenshot({ type: 'png', fullPage: true }).catch(() => null);
    if (full && full.length < 12e6) fs.writeFileSync(path.join(out, 'shots', `${rec.slug}.full.png`), full);
    if (rec.lumaStdev < 2) add({ severity: 'error', check: 'blank-frame', url, detail: `viewport screenshot is uniform (luma stdev ${rec.lumaStdev})` });
    if (!rec.title) add({ severity: 'warn', check: 'no-title', url, detail: 'document has no <title>' });
    if (!rec.viewportMeta) add({ severity: 'warn', check: 'no-viewport-meta', url, detail: 'no <meta name=viewport>; phones render it zoomed out' });
    if (rec.overflowPx > 1) add({ severity: 'warn', check: 'horizontal-overflow', url, detail: `page is ${rec.overflowPx}px wider than the ${vp.width}px viewport; widest: ${rec.wide.join(' | ')}` });
    if (rec.smallCount) add({ severity: 'warn', check: 'small-touch-target', url, detail: `${rec.smallCount} controls under 24px: ${rec.small.slice(0, 5).join(' | ')}` });
    if (rec.imgsNoAlt) add({ severity: 'info', check: 'img-no-alt', url, detail: `${rec.imgsNoAlt} images without alt` });
    await page.waitForTimeout(300);
    rec.netBytes = netBytes;
    const mb = Math.max(rec.bytes, netBytes) / 1e6;
    if (mb > (site.page_weight_budget_mb || 5)) add({ severity: 'warn', check: 'page-weight', url, detail: `${mb.toFixed(1)} MB transferred (budget ${site.page_weight_budget_mb} MB)` });
    rec.clicks = await clickSweep(page, url);
    for (const l of rec.links || []) { const n = norm(l); if (inScope(n) && !seen.has(n)) queue.push(n); }
    for (const l of new Set((rec.links || []).map(norm).filter((l) => l.startsWith(site.scope) && !inScope(l)))) {
      const r = await ctx.request.head(l, { timeout: 20000 }).catch(() => null);
      if (!r || r.status() >= 400) add({ severity: 'error', check: 'broken-link', url, detail: `${r ? r.status() : 'no response'} ${l}` });
    }
    delete rec.links;
  } catch (e) {
    rec.error = String(e).slice(0, 300);
    add({ severity: 'error', check: 'load-failed', url, detail: rec.error });
  }
  rec.console = cons; rec.pageErrors = perr; rec.failedRequests = bad;
  for (const c of cons) add({ severity: 'error', check: 'console-error', url, detail: c });
  for (const c of perr) add({ severity: 'error', check: 'page-error', url, detail: c });
  for (const c of bad) if (c.startsWith('4') || c.startsWith('5') || !/ERR_ABORTED/.test(c)) add({ severity: c.includes(site.scope) ? 'error' : 'warn', check: 'failed-request', url, detail: c });
  pages.push(rec);
  await page.close();
}
if (queue.length) add({ severity: 'info', check: 'coverage-cap', url: site.base, detail: `${queue.length} in-scope URLs left unvisited at max_pages=${maxPages}` });

// Spec journeys (journeys.mjs): each returns {id, spec, pass, detail}; a journey that cannot run is a coverage gap.
const jres = [];
for (const j of (journeys[args.site] || [])) {
  if (j.viewports && !j.viewports.includes(vpName)) continue;
  const page = await ctx.newPage();
  const t0 = Date.now();
  try {
    const r = await j.run({ page, base: site.base, vp, vpName, out, ctx });
    jres.push({ id: j.id, spec: j.spec, title: j.title, ms: Date.now() - t0, ...r });
  } catch (e) {
    jres.push({ id: j.id, spec: j.spec, title: j.title, ms: Date.now() - t0, pass: null, detail: 'coverage gap: ' + String(e).slice(0, 300) });
  }
  await page.close();
}
for (const j of jres) if (j.pass === false) add({ severity: 'error', check: 'journey:' + j.id, url: site.base, detail: `${j.title} [${j.spec}]: ${j.detail}` });

await browser.close();
const summary = { site: args.site, viewport: vpName, base: site.base, pages: pages.length, ms: Date.now() - started,
  errors: findings.filter((f) => f.severity === 'error').length, warns: findings.filter((f) => f.severity === 'warn').length,
  journeys: { pass: jres.filter((j) => j.pass === true).length, fail: jres.filter((j) => j.pass === false).length, gap: jres.filter((j) => j.pass === null).length },
  playwright: JSON.parse(fs.readFileSync(new URL('./node_modules/playwright/package.json', import.meta.url))).version };
fs.writeFileSync(path.join(out, 'pages.json'), JSON.stringify(pages, null, 1));
fs.writeFileSync(path.join(out, 'findings.json'), JSON.stringify(findings, null, 1));
fs.writeFileSync(path.join(out, 'journeys.json'), JSON.stringify(jres, null, 1));
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary));
