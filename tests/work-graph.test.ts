import test from "node:test";
import assert from "node:assert/strict";
import { classifyWorkstream, extractRefs, laneLayout } from "../lib/work-graph.ts";

test("extractRefs finds bare, cross-repo and URL refs and skips code", () => {
  const body = [
    "Carrier #123356 closes #123345.",
    "See NousResearch/hermes-agent#6642 and https://github.com/kvnloo/hermes-maintainer/issues/27.",
    "`#999` and ```\n#888\n``` are code. Colour &#35; is not a ref. A heading # 1 is not either.",
    "| #129761 | row |",
  ].join("\n");
  const refs = extractRefs(body, "NousResearch/hermes-agent").map((r) => `${r.repo}#${r.number}`).sort();
  assert.deepEqual(refs, [
    "NousResearch/hermes-agent#123345",
    "NousResearch/hermes-agent#123356",
    "NousResearch/hermes-agent#129761",
    "NousResearch/hermes-agent#6642",
    "kvnloo/hermes-maintainer#27",
  ]);
});

test("laneLayout puts kinds in lane order, active first, and wraps long lanes without overlap", () => {
  const items = [
    ...Array.from({ length: 9 }, (_, i) => ({ id: `t${i}`, kind: "tracking", state: i === 0 ? "OPEN" : "CLOSED", tracked: i })),
    { id: "p1", kind: "pattern", state: "OPEN", tracked: 3 },
  ];
  const l = laneLayout(items, { w: 100, h: 50 }, 4);
  assert.deepEqual(l.lanes.map((x) => x.id), ["pattern", "tracking"]);
  assert.ok(l.positions.p1.x < l.lanes[1].x, "pattern lane is left of tracking");
  const t = l.lanes[1];
  assert.deepEqual(l.positions.t0, { x: t.x + 20, y: 72 }, "the open item is first in its lane even though it tracks the least");
  assert.ok(l.positions.t8.y === 72 + (50 + 20) && l.positions.t8.x === t.x + 20, "then the most-tracked closed item");
  assert.equal(new Set(Object.values(l.positions).map((p) => `${p.x},${p.y}`)).size, items.length, "no two cards share a slot");
  for (const id of Object.keys(l.positions).filter((k) => k.startsWith("t"))) {
    const p = l.positions[id];
    assert.ok(p.x >= t.x && p.x + 100 <= t.x + t.w && p.y + 50 <= t.h, `${id} inside its lane`);
  }
});

test("classifyWorkstream sorts our tracker titles into columns", () => {
  const k = (t: string, n = 0) => classifyWorkstream(t, n)?.kind ?? null;
  assert.equal(k("[Wave] Silent failures → fail loud: a no-silent-failure convention"), "pattern");
  assert.equal(k("[Wave] Error messages lie — one convention plus a sweep"), "pattern");
  assert.equal(k("Close wave: Desktop PRs superseded by 2026-09-15→30 landings (20 rows)"), "triage");
  assert.equal(k("Salvage wave: 9 open issues, each with one A/B-verified carrier"), "triage");
  assert.equal(k("[Wave] User-visible latency: attribute → overlap → eliminate"), "reliability");
  assert.equal(k("[Wave] state.db / WAL reliability — landing-evidence style"), "reliability");
  assert.equal(k("RFC: Hermes Mesh — turn opt-in household hardware into an edge fabric"), "rfc");
  assert.equal(k("[Architecture]: Make doctor consume runtime-owned health contracts"), "rfc");
  assert.equal(k("[UX]: TUI /voice parity checklist (tracking, non-blocking)"), "tracking");
  assert.equal(k("[Wave] Landed but still open — stale issues with a merged fix"), "triage");
  assert.equal(k("[Bug]: gateway drops a message"), null);
  assert.equal(k("[Bug]: gateway drops a message", 6), "tracking");
});
