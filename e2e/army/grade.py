#!/usr/bin/env python3
"""Grade a tester-army run: canary recall gates each lane, then site findings and spec journeys roll up.

    python3 -I grade.py <run dir>      # writes <run>/FINDINGS.md and <run>/grade.json; exit 1 if any lane is void
A lane is VOID (its site results are not trusted) unless its canary sweep found every seeded defect.
"""
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ARMY = Path(__file__).resolve().parent
EXP = json.loads((ARMY / 'canary/expected.json').read_text())


def load(p, default):
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return default


def canary(lane, vp):
    f = load(lane / 'out/canary/findings.json', None)
    if f is None:
        return {'valid': False, 'why': 'no canary output'}
    want = [c for c in EXP['expected'] if c not in EXP.get('not_on', {}).get(vp, [])]
    got = {x['check'] for x in f}
    miss = [c for c in want if c not in got]
    bad = [m for m in EXP.get('must_not', []) if any(x['check'] == m['check'] and m['detail_contains'] in x['detail'] for x in f)]
    return {'valid': not miss and not bad, 'recall': '%d/%d' % (len(want) - len(miss), len(want)), 'missed': miss,
            'false_positive': [m['detail_contains'] for m in bad]}


def main():
    run = Path(sys.argv[1]).resolve()
    meta = load(run / 'run.json', {})
    lanes, void = [], 0
    by_site = defaultdict(list)
    for lane in sorted(p for p in run.iterdir() if p.is_dir()):
        lj = load(lane / 'lane.json', {})
        site, vp = lj.get('site'), lj.get('viewport')
        if not site:
            continue
        c = canary(lane, vp)
        s = load(lane / 'out/site/summary.json', {})
        f = load(lane / 'out/site/findings.json', [])
        j = load(lane / 'out/site/journeys.json', [])
        rec = {'lane': lane.name, 'site': site, 'viewport': vp, 'sandbox': lj.get('sandbox'), 'ok': lj.get('ok'),
               'error': lj.get('error'), 'canary': c, 'summary': s, 'findings': f, 'journeys': j,
               'usage_s': (lj.get('usage') or {}).get('usageSeconds') or (lj.get('usage') or {}).get('seconds'),
               'deleted': lj.get('deleted')}
        void += not c['valid']
        lanes.append(rec)
        by_site[site].append(rec)

    L = ['# Tester army findings', '',
         'Run `%s` · repo `%s` · payload `%s`' % (run.name, (meta.get('repo_sha') or '?')[:12], (meta.get('payload_sha256') or '?')[:12]),
         'No model takes part in any verdict. A lane counts only when its canary sweep finds every seeded defect.', '',
         '## Lanes', '', '| lane | sandbox | canary | pages | errors | warns | journeys pass/fail/gap | deleted |', '|---|---|---|---|---|---|---|---|']
    for r in lanes:
        s, jj = r['summary'], r['summary'].get('journeys', {})
        L.append('| %s | %s | %s %s | %s | %s | %s | %s/%s/%s | %s |' % (
            r['lane'], r['sandbox'] or '-', 'OK' if r['canary']['valid'] else 'VOID', r['canary'].get('recall', r['canary'].get('why', '')),
            s.get('pages', '-'), s.get('errors', '-'), s.get('warns', '-'), jj.get('pass', '-'), jj.get('fail', '-'), jj.get('gap', '-'),
            r['deleted']))
        if r['error']:
            L.append('|  | lane error: %s | | | | | | |' % r['error'].replace('|', '/'))
        if r['canary'].get('missed'):
            L.append('|  | canary missed: %s | | | | | | |' % ', '.join(r['canary']['missed']))
    for site, rs in by_site.items():
        L += ['', '## %s' % site, '', '### Spec journeys', '', '| journey | spec | ' + ' | '.join(r['viewport'] for r in rs) + ' |',
              '|---|---|' + '---|' * len(rs)]
        ids = []
        for r in rs:
            for j in r['journeys']:
                if j['id'] not in ids:
                    ids.append(j['id'])
        for jid in ids:
            cells, spec, title = [], '', ''
            for r in rs:
                j = next((x for x in r['journeys'] if x['id'] == jid), None)
                if j:
                    spec, title = j['spec'], j['title']
                cells.append('-' if not j else ('PASS' if j['pass'] else 'FAIL' if j['pass'] is False else 'GAP') + ': ' + (j.get('detail') or '')[:110].replace('|', '/'))
            L.append('| %s — %s | %s | %s |' % (jid, title, spec.replace('|', '/'), ' | '.join(cells)))
        L += ['', '### Findings by check', '']
        cnt = Counter()
        ex = {}
        for r in rs:
            if not r['canary']['valid']:
                continue
            for f in r['findings']:
                if f['check'].startswith('journey:'):
                    continue
                k = (f['severity'], f['check'], r['viewport'])
                cnt[k] += 1
                ex.setdefault(k, '%s — %s' % (f['url'].split('/', 3)[-1] or '/', f['detail'][:220]))
        for (sev, chk, vp), n in sorted(cnt.items(), key=lambda x: ({'error': 0, 'warn': 1, 'info': 2}[x[0][0]], x[0][1], x[0][2])):
            L.append('- **%s** `%s` [%s] ×%d — e.g. %s' % (sev, chk, vp, n, ex[(sev, chk, vp)].replace('\n', ' ')))
    L += ['', 'Screenshots: `<lane>/out/site/shots/*.png`. Raw: `<lane>/out/site/{pages,findings,journeys}.json`.']
    (run / 'FINDINGS.md').write_text('\n'.join(L) + '\n')
    (run / 'grade.json').write_text(json.dumps({'void_lanes': void, 'lanes': [{k: v for k, v in r.items() if k != 'findings'} for r in lanes]}, indent=1))
    print('graded %d lanes, %d void -> %s' % (len(lanes), void, run / 'FINDINGS.md'))
    return 1 if void else 0


if __name__ == '__main__':
    sys.exit(main())
