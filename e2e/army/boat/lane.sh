#!/usr/bin/env bash
# One Boat lane: install pinned Playwright + Chromium, prove the canary, then sweep LANE_SITE at LANE_VIEWPORT.
# Writes /home/user/army/out/ and tars it to /tmp/army-results.tgz. Never needs a secret.
set -uo pipefail
cd /home/user/army
exec > >(tee out-lane.log) 2>&1
echo "lane site=$LANE_SITE viewport=$LANE_VIEWPORT start=$(date -u +%FT%TZ)"
mkdir -p out
{ npm install --no-audit --no-fund --loglevel=error && npx playwright install --with-deps chromium; } > out/setup.log 2>&1
echo "setup exit=$?"
head -c 2000000 /dev/urandom > canary/big.bin
( cd canary && python3 -m http.server 8799 --bind 127.0.0.1 >/dev/null 2>&1 & )
sleep 1
node sweep.mjs --site canary --viewport "$LANE_VIEWPORT" --out out/canary > out/canary.log 2>&1; echo "canary exit=$?"
node sweep.mjs --site "$LANE_SITE" --viewport "$LANE_VIEWPORT" --out out/site > out/site.log 2>&1; echo "site exit=$?"
echo "end=$(date -u +%FT%TZ)"
cp out-lane.log out/lane.log
tar -czf /tmp/army-results.tgz -C /home/user/army out
echo DONE
