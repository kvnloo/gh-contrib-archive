#!/usr/bin/env python3
"""Run the tester army on Boat: one disposable sandbox per (site, viewport) lane, all in parallel.

    python3 -I boat/up.py                      # all sites x phone/tablet/desktop
    ONLY='hermes-maintainer:phone' python3 -I boat/up.py
    OUT=runs/x KEEP=1 python3 -I boat/up.py    # KEEP=1 leaves sandboxes up for debugging (still TTL-capped)

Each lane: `boat new --no-env` (no account secrets reach it) with the army files written by --file, runs
boat/lane.sh detached, serves its results on a private `boat host` URL, and is deleted after collection.
Refuses to start when a start would cost money (wallet, extra starts, plan exhausted).
Files go up via --file and come back over HTTPS because `boat scp` is refused inside the Studio sandbox.
"""
import concurrent.futures as cf
import hashlib
import json
import os
import subprocess
import sys
import tarfile
import time
import urllib.parse as up
from pathlib import Path

ARMY = Path(__file__).resolve().parent.parent
REPO = ARMY.parent.parent
CFG = json.loads((ARMY / 'sites.json').read_text())
FILES = ['package.json', 'sites.json', 'sweep.mjs', 'journeys.mjs', 'canary/index.html', 'canary/wide.html', 'canary/expected.json', 'boat/lane.sh']
LANE_TIMEOUT = int(os.getenv('LANE_TIMEOUT', '1800'))


def boat(*args, timeout=300):
    p = subprocess.run(['boat', '--no-update', '--json', *map(str, args)], capture_output=True, text=True, timeout=timeout)
    rows = [json.loads(l) for l in p.stdout.splitlines() if l.strip().startswith('{')]
    if p.returncode and not rows:
        raise RuntimeError('boat %s failed: %s' % (args[0], (p.stderr or p.stdout).strip()[:300]))
    return rows


def guard_budget():
    lim = boat('limits', '--all')[-1]
    why = []
    if not lim.get('canStart'):
        why.append('canStart=false (%s)' % lim.get('startBlockedReason'))
    if lim.get('nextStartDollars', 1) != 0:
        why.append('next start costs $%s' % lim.get('nextStartDollars'))
    if (lim.get('keepGoing') or {}).get('enabled'):
        why.append('extra starts (paid) are on')
    if (lim.get('planIncluded') or {}).get('vmHoursRemaining', 0) < 5:
        why.append('under 5 plan VM hours left')
    if why:
        raise SystemExit('budget guard refused: ' + '; '.join(why))
    return {k: lim.get(k) for k in ('creditBalanceHours', 'nextStartDollars', 'starts')}


def lanes():
    only = os.getenv('ONLY', '')
    out = []
    for site in CFG['sites']:
        if site == 'canary':
            continue
        for vp in CFG['viewports']:
            name = '%s:%s' % (site, vp)
            if not only or any(o and o in name for o in only.split(',')):
                out.append((site, vp))
    return out


def run_lane(site, vp, out):
    lane_dir = out / ('%s-%s' % (site, vp))
    lane_dir.mkdir(parents=True, exist_ok=True)
    rec = {'site': site, 'viewport': vp, 'started': time.strftime('%FT%TZ', time.gmtime())}
    sid = None
    try:
        args = ['new', '--no-env', '--ttl', str(LANE_TIMEOUT + 900), '--name', 'army-%s-%s' % (site, vp)]
        for f in FILES:
            args += ['--file', 'army/%s=%s' % (f, ARMY / f)]
        rows = boat(*args, timeout=600)
        sid = next(r['id'] for r in rows if r.get('id'))
        rec['sandbox'] = sid
        ready = [r for r in rows if r.get('event') == 'ready']
        if not ready:
            raise RuntimeError('sandbox never reported ready')
        boat('exec', sid, '--detach', '--', 'env', 'LANE_SITE=%s' % site, 'LANE_VIEWPORT=%s' % vp,
             'bash', '/home/user/army/boat/lane.sh')
        t0 = time.time()
        while time.time() - t0 < LANE_TIMEOUT:
            time.sleep(20)
            r = boat('exec', sid, '--timeout', 30, '--', 'bash', '-c', 'test -f /tmp/army-results.tgz && echo READY || tail -2 /home/user/army/out-lane.log 2>/dev/null')[-1]
            if 'READY' in (r.get('stdout') or ''):
                break
        else:
            raise RuntimeError('lane timed out after %ss' % LANE_TIMEOUT)
        rec['lane_seconds'] = round(time.time() - t0)
        boat('exec', sid, '--detach', '--', 'bash', '-c', 'cd /tmp && python3 -m http.server 8800 --bind 0.0.0.0')
        time.sleep(2)
        host = boat('host', sid, '8800')[-1]
        u = up.urlsplit(host['url'])
        jar = lane_dir / '.cookies'
        subprocess.run(['curl', '-s', '-c', str(jar), '-o', '/dev/null', host['url']], timeout=60, check=True)
        tgz = lane_dir / 'results.tgz'
        code = subprocess.run(['curl', '-s', '-b', str(jar), '-o', str(tgz), '-w', '%{http_code}',
                               up.urlunsplit((u.scheme, u.netloc, '/army-results.tgz', '', ''))],
                              capture_output=True, text=True, timeout=600).stdout
        jar.unlink(missing_ok=True)
        if code != '200':
            raise RuntimeError('results download HTTP %s' % code)
        with tarfile.open(tgz) as t:
            try:
                t.extractall(lane_dir, filter='data')
            except TypeError:  # python < 3.12 without the filter argument
                t.extractall(lane_dir)
        tgz.unlink()
        rec['ok'] = True
    except Exception as e:  # noqa: BLE001 - recorded as a coverage gap, never a pass
        rec['ok'] = False
        rec['error'] = str(e)[:500]
    finally:
        if sid:
            try:
                rec['usage'] = boat('usage', sid)[-1]
            except Exception as e:  # noqa: BLE001
                rec['usage_error'] = str(e)[:200]
            if not os.getenv('KEEP'):
                try:
                    boat('delete', sid, '--yes')
                    rec['deleted'] = True
                except Exception as e:  # noqa: BLE001
                    rec['deleted'] = False
                    rec['delete_error'] = str(e)[:200]
    rec['ended'] = time.strftime('%FT%TZ', time.gmtime())
    (lane_dir / 'lane.json').write_text(json.dumps(rec, indent=1))
    return rec


def main():
    out = Path(os.getenv('OUT') or (Path.home() / '.local/state/e2e-army/runs' / time.strftime('%Y%m%dT%H%M%SZ', time.gmtime()))).resolve()
    out.mkdir(parents=True, exist_ok=True)
    budget = guard_budget()
    sel = lanes()
    sha = subprocess.run(['git', '-C', str(REPO), 'rev-parse', 'HEAD'], capture_output=True, text=True).stdout.strip()
    payload = hashlib.sha256(b''.join((ARMY / f).read_bytes() for f in FILES)).hexdigest()
    run = {'repo_sha': sha, 'payload_sha256': payload, 'lanes': ['%s:%s' % l for l in sel], 'budget_before': budget,
           'started': time.strftime('%FT%TZ', time.gmtime()), 'out': str(out)}
    print(json.dumps({'out': str(out), 'lanes': run['lanes']}), flush=True)
    with cf.ThreadPoolExecutor(max_workers=min(12, len(sel))) as ex:
        recs = list(ex.map(lambda l: run_lane(l[0], l[1], out), sel))
    run['results'] = recs
    run['ended'] = time.strftime('%FT%TZ', time.gmtime())
    left = [s for s in boat('list')[-1].get('sandboxes', []) if (s.get('name') or '').startswith('army-') and s.get('id') in {r.get('sandbox') for r in recs}]
    run['owned_sandboxes_left'] = [s['id'] for s in left]
    (out / 'run.json').write_text(json.dumps(run, indent=1))
    subprocess.run([sys.executable, '-I', str(ARMY / 'grade.py'), str(out)])
    return 0 if all(r.get('ok') for r in recs) else 1


if __name__ == '__main__':
    sys.exit(main())
