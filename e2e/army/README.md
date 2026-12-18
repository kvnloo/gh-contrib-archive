# Tester army

Deterministic end-to-end sweeps of the public sites (`sites.json`: gh-contrib-archive and hermes-maintainer) on
phone, tablet and desktop. Each (site, viewport) lane runs in its own disposable [Boat](https://boat.dev) sandbox,
in parallel. No model takes part in any verdict.

```sh
python3 -I boat/up.py                               # 2 sites x 3 viewports = 6 lanes
ONLY='hermes-maintainer:phone' python3 -I boat/up.py
python3 -I grade.py ~/.local/state/e2e-army/runs/<run>   # re-grade a run
```

What a lane does (`boat/lane.sh`):

1. Installs the pinned Playwright + Chromium. The sandbox is created with `--no-env`, so no account secret reaches it.
2. **Canary.** Sweeps `canary/index.html`, which carries seeded defects (dead button, overflow, console and page
   errors, 404 link, tiny tap target, over-budget payload, missing viewport meta). If the sweep misses any expected
   defect (`canary/expected.json`), the lane is **VOID** and its site results are not trusted.
3. **Sweep** (`sweep.mjs`). Crawls the site from its seeds. On every page it records HTTP status, console errors,
   page errors, failed requests, a blank-frame check on the screenshot, horizontal overflow, touch targets under
   24 px (phone), page weight, broken links and no-op controls (a click that changes no DOM, URL or scroll).
4. **Spec journeys** (`journeys.mjs`). Each journey checks one requirement in [`SPECS.md`](SPECS.md). A journey that
   can't run is a coverage gap, never a pass.

Each run writes `~/.local/state/e2e-army/runs/<UTC>/`:

- `run.json`: repo SHA, payload hash, budget snapshot, sandbox ids, per-lane usage, and a deletion check.
- `<site>-<viewport>/out/`: `{pages,findings,journeys,summary}.json` and screenshots.
- `FINDINGS.md`: the lane table, a journey × viewport matrix and findings grouped by check.

`boat/up.py` refuses to start when a start would cost money (wallet, paid extra starts, plan nearly used up). It
deletes every sandbox after collection. Results come back over the lane's private `boat host` URL.
