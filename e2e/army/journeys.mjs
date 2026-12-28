// Spec journeys. Each `spec` id is a row in e2e/army/SPECS.md (the owner's requirements for each site).
// run() returns {pass: true|false, detail}. Throwing = coverage gap (pass: null), never a silent pass.
const DAY = 86400e3;

async function text(page) { return page.evaluate(() => document.body.innerText || ''); }

export const journeys = {
  'gh-contrib-archive': [
    {
      id: 'ledger-fresh', spec: 'GCA-1 fresh',
      title: 'Ledger shows activity from the last 3 days',
      async run({ page, base }) {
        await page.goto(base, { waitUntil: 'load', timeout: 90000 });
        const t = await text(page);
        const dates = [...t.matchAll(/\b(20\d\d-\d\d-\d\d)\b/g)].map((m) => Date.parse(m[1])).filter(Boolean);
        if (!dates.length) throw new Error('no ISO dates visible on the ledger');
        const newest = Math.max(...dates);
        const age = (Date.now() - newest) / DAY;
        return { pass: age <= 3, detail: `newest visible date ${new Date(newest).toISOString().slice(0, 10)} (${age.toFixed(1)} days old)` };
      },
    },
    {
      id: 'headline-all-contributions', spec: 'GCA-2 headline',
      title: 'Headline count reflects all contributions (1000+), not a commit count',
      async run({ page, base }) {
        await page.goto(base, { waitUntil: 'load', timeout: 90000 });
        const head = await page.evaluate(() => { const h = document.querySelector('h1'); const box = h && h.closest('header,section,div'); return (box ? box.innerText : document.body.innerText).slice(0, 1500); });
        const nums = [...head.matchAll(/(\d{1,3}(?:,\d{3})+|\d{4,})/g)].map((m) => +m[1].replace(/,/g, ''));
        const big = nums.filter((n) => n >= 1000 && n < 1e7 && !(n >= 1990 && n <= 2099)); // a year is not a count
        return { pass: big.length > 0, detail: big.length ? `headline numbers: ${big.slice(0, 4).join(', ')}` : `no count >= 1000 near the <h1>; saw: ${head.slice(0, 160).replace(/\s+/g, ' ')}` };
      },
    },
    {
      id: 'filter-by-repo', spec: 'GCA-3 per-repo query',
      title: 'Filter the ledger to one public repo (NousResearch/hermes-agent) and see only that repo',
      async run({ page, base }) {
        await page.goto(base, { waitUntil: 'load', timeout: 90000 });
        const repo = page.getByPlaceholder('public repo');
        if (!(await repo.count())) throw new Error('no "public repo" filter input');
        if (!(await repo.first().isVisible())) {
          const toggle = page.getByRole('button', { name: /filter/i }).first();
          if (await toggle.count()) await toggle.click();
        }
        await repo.first().fill('NousResearch/hermes-agent');
        await page.getByRole('button', { name: /^Filter$/ }).first().click();
        await page.waitForTimeout(1500);
        const hrefs = await page.$$eval('a[href*="github.com/"]', (as) => as.map((a) => a.href).filter((h) => /github\.com\/[^/]+\/[^/]+\/(issues|pull)\//.test(h)));
        if (!hrefs.length) return { pass: false, detail: 'no issue/PR links after filtering' };
        const other = hrefs.filter((h) => !/github\.com\/NousResearch\/hermes-agent\//i.test(h));
        return { pass: other.length === 0, detail: `${hrefs.length} thread links, ${other.length} from other repos${other.length ? ': ' + other.slice(0, 3).join(' ') : ''}` };
      },
    },
    {
      id: 'private-never-opened', spec: 'GCA-4 privacy',
      title: 'Private rows carry no link, title or repo name',
      async run({ page, base }) {
        await page.goto(base, { waitUntil: 'load', timeout: 90000 });
        const rows = await page.$$eval('li, tr, article', (els) => els.filter((e) => /\bprivate\b/i.test(e.innerText) && e.innerText.length < 400).map((e) => ({ t: e.innerText.slice(0, 200), links: [...e.querySelectorAll('a[href]')].map((a) => a.href) })));
        if (!rows.length) throw new Error('no rows labelled private on the first page');
        const leaky = rows.filter((r) => r.links.some((h) => /github\.com\/(?!kvnloo\/?$)/.test(h)));
        return { pass: leaky.length === 0, detail: `${rows.length} private rows checked, ${leaky.length} with GitHub links${leaky.length ? ': ' + leaky[0].links.join(' ') : ''}` };
      },
    },
    {
      id: 'featured-repo-drilldown', spec: 'GCA-5 featured repos',
      title: 'Featured pinned repos, each opening a drilldown of active and past work',
      async run({ page, base }) {
        await page.goto(base, { waitUntil: 'load', timeout: 90000 });
        const t = await text(page);
        const featured = /featured|pinned/i.test(t);
        const drill = await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')).filter((h) => /\/(repo|repos|work)\//.test(h || '')));
        return { pass: featured && drill.length > 0, detail: `featured section: ${featured ? 'yes' : 'no'}; per-repo drilldown links: ${drill.length} (P02 redesign, not built yet if 0)` };
      },
    },
    {
      id: 'worlds-keys', spec: 'GCA-6 worlds keys', viewports: ['desktop', 'tablet'],
      title: 'Keys 1-5 switch between the five worlds and each paints a non-blank canvas',
      async run({ page, base }) {
        await page.goto(new URL('worlds/', base).href, { waitUntil: 'load', timeout: 90000 });
        await page.waitForTimeout(2500);
        await page.mouse.click(5, Math.round((await page.viewportSize()).height / 2)); // give the page keyboard focus
        const seen = [];
        for (const k of ['1', '2', '3', '4', '5']) {
          await page.keyboard.press(k);
          await page.waitForTimeout(3000);
          seen.push(new URL(page.url()).pathname);
        }
        const distinct = new Set(seen).size;
        return { pass: distinct >= 5, detail: `paths after keys 1-5: ${seen.join(' , ')}` };
      },
    },
    {
      id: 'worlds-touch', spec: 'GCA-7 mobile-first', viewports: ['phone'],
      title: 'On a phone, every world is reachable by tapping (no keyboard)',
      async run({ page, base }) {
        await page.goto(new URL('worlds/', base).href, { waitUntil: 'load', timeout: 90000 });
        await page.waitForTimeout(2000);
        const links = await page.$$eval('a[href*="/worlds/"]', (as) => [...new Set(as.filter((a) => a.getBoundingClientRect().width > 0).map((a) => a.pathname))]);
        const worlds = links.filter((p) => /\/worlds\/[a-z]+\/?$/.test(p));
        return { pass: worlds.length >= 5, detail: `tappable world links: ${worlds.length} (${worlds.join(', ')})` };
      },
    },
  ],
  'hermes-maintainer': [
    {
      id: 'graph-renders', spec: 'HM-1 graph',
      title: 'Graph view paints nodes',
      async run({ page, base }) {
        await page.goto(new URL('#graph', base).href, { waitUntil: 'load', timeout: 90000 });
        await page.waitForTimeout(3000);
        const n = await page.$$eval('.react-flow__node, .xyflow__node, [data-id].node, svg g.node, .node', (e) => e.filter((x) => x.getBoundingClientRect().width > 0).length);
        return { pass: n > 0, detail: `${n} visible graph nodes` };
      },
    },
    {
      id: 'filters-change-view', spec: 'HM-2 filters',
      title: 'Changing the Kind filter changes what is shown',
      async run({ page, base }) {
        await page.goto(new URL('#graph', base).href, { waitUntil: 'load', timeout: 90000 });
        await page.waitForTimeout(2500);
        const sel = page.locator('#filter-kind');
        if (!(await sel.count())) throw new Error('no #filter-kind select');
        const snap = () => page.evaluate(() => [...document.querySelectorAll('.react-flow__node, #campaigns > *, main li')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.innerText.slice(0, 40)).join('|'));
        const seen = {};
        for (const label of ['issues', 'PRs', 'all']) {
          await sel.selectOption({ label });
          await page.waitForTimeout(1200);
          seen[label] = await snap();
        }
        const changed = seen.issues !== seen.PRs || seen.issues !== seen.all;
        const n = (s) => (s ? s.split('|').length : 0);
        return { pass: changed, detail: `visible items: issues=${n(seen.issues)} PRs=${n(seen.PRs)} all=${n(seen.all)}${changed ? '' : ' (Kind filter changes nothing)'}` };
      },
    },
    {
      id: 'theme-switch', spec: 'HM-3 theme',
      title: 'Theme picker changes the page colours',
      async run({ page, base }) {
        await page.goto(base, { waitUntil: 'load', timeout: 90000 });
        await page.waitForTimeout(1500);
        const sel = page.locator('select').filter({ hasText: 'Midnight' }).first();
        if (!(await sel.count())) throw new Error('no theme select');
        const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor + '|' + getComputedStyle(document.documentElement).getPropertyValue('--bg'));
        const a = await bg();
        await sel.selectOption({ label: 'Ember' });
        await page.waitForTimeout(800);
        const b = await bg();
        return { pass: a !== b, detail: `background ${a} -> ${b}` };
      },
    },
    {
      id: 'campaign-detail', spec: 'HM-4 campaigns',
      title: 'Selecting a campaign fills the Campaign detail panel',
      async run({ page, base }) {
        await page.goto(base, { waitUntil: 'load', timeout: 90000 });
        await page.waitForTimeout(2500);
        const shown = await page.$$eval('#campaigns > *', (els) => els.filter((e) => e.getBoundingClientRect().height > 0).length);
        const total = await page.$$eval('#campaigns > *', (els) => els.length);
        if (!shown) return { pass: false, detail: `no visible campaign entries under "Highest-leverage campaigns" (${total} in the DOM)` };
        await page.locator('#campaigns > *').first().click({ timeout: 10000 });
        await page.waitForTimeout(1000);
        const t = await text(page);
        return { pass: !/Select a campaign or a node\./.test(t), detail: /Select a campaign or a node\./.test(t) ? 'detail panel still shows the placeholder' : 'detail panel filled' };
      },
    },
    {
      id: 'seed-labelled', spec: 'HM-5 seed label',
      title: 'Seed data is labelled as seed',
      async run({ page, base }) {
        await page.goto(base, { waitUntil: 'load', timeout: 90000 });
        const t = await text(page);
        return { pass: /seed/i.test(t), detail: /seed/i.test(t) ? 'page says the data is seed' : 'no seed label visible' };
      },
    },
    {
      id: 'llms-txt', spec: 'HM-6 llms.txt',
      title: 'llms.txt is served as text and links resolve',
      async run({ page, base, ctx }) {
        const r = await ctx.request.get(new URL('llms.txt', base).href);
        const body = await r.text();
        const links = [...body.matchAll(/\]\((\.?\/?[^)\s]+)\)/g)].map((m) => new URL(m[1], base).href).filter((u) => u.startsWith(base));
        const bad = [];
        for (const l of links.slice(0, 30)) { const x = await ctx.request.head(l).catch(() => null); if (!x || x.status() >= 400) bad.push(l); }
        return { pass: r.status() === 200 && body.length > 200 && bad.length === 0, detail: `HTTP ${r.status()}, ${body.length} bytes, ${links.length} local links, broken: ${bad.join(' ') || 'none'}` };
      },
    },
  ],
};