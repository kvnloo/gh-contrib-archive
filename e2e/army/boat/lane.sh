#!/usr/bin/env bash
# One Boat lane: install pinned Playwright + Chromium, prove the canary, then sweep LANE_SITE at LANE_VIEWPORT.
# Writes /home/user/army/out/ and tars it to /tmp/army-results.tgz. Never needs a secret.
set -uo pipefail
cd /home/user/army
exec > >(tee out-lane.log) 2>&1
echo "lane site=$LANE_SITE viewport=$LANE_VIEWPORT start=$(date -u +%FT%TZ)"
mkdir -p out
# apt mirrors on fresh VMs fail now and then ("Some index files failed to download"): retry the browser install.
npm install --no-audit --no-fund --loglevel=error > out/setup.log 2>&1
for try in 1 2 3; do npx playwright install --with-deps chromium >> out/setup.log 2>&1 && break; echo "browser install try $try failed" >> out/setup.log; sleep 20; done
echo "setup exit=$?"
# 2 MB render-blocking script: always fully loaded before the load event, so the page-weight canary is deterministic.
{ printf '/*'; head -c 1500000 /dev/urandom | base64; printf '*/\n'; } > canary/big.js
( cd canary && python3 -m http.server 8799 --bind 127.0.0.1 >/dev/null 2>&1 & )
sleep 1
node sweep.mjs --site canary --viewport "$LANE_VIEWPORT" --out out/canary > out/canary.log 2>&1; echo "canary exit=$?"
node sweep.mjs --site "$LANE_SITE" --viewport "$LANE_VIEWPORT" --out out/site > out/site.log 2>&1; echo "site exit=$?"
echo "end=$(date -u +%FT%TZ)"
cp out-lane.log out/lane.log
tar -czf /tmp/army-results.tgz -C /home/user/army out
echo DONE
