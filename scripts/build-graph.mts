// Build a public work map from the archive DB and its verified thread snapshot. No network access.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { classifyWorkstream, laneLayout, WORKSTREAM_KINDS } from "../lib/work-graph.ts";

const [repoArg, ...rest] = process.argv.slice(2);
if (!repoArg || !repoArg.includes("/")) throw new Error("usage: build-graph.mts OWNER/REPO [--author LOGIN]");
const author = rest[rest.indexOf("--author") + 1] && rest.includes("--author") ? rest[rest.indexOf("--author") + 1] : "kvnloo";
const [owner, name] = repoArg.split("/");

type Thread = {
  key: string; repo: string; number: number; kind: "issue" | "pr"; title: string; state: string; url: string;
  author: string | null; createdAt: string; closedAt: string | null; labels: string[]; closes: string[];
};

type GNode = {
  __typename: string; number: number; title: string; state: string; url: string; createdAt: string; closedAt?: string | null;
  author?: { login: string } | null; refs?: string[]; closes?: string[];
  labels?: { nodes: { name: string }[] }; repository?: { nameWithOwner: string; visibility: string };
};
type Row = { repo: string; number: number; type: string; n: number };

const threadKey = (repo: string, number: number) => `${repo.toLowerCase()}#${number}`;

function toThread(n: GNode | null | undefined): Thread | null {
  if (!n || n.repository?.visibility !== "PUBLIC") return null;
  const repo = n.repository.nameWithOwner;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isSafeInteger(n.number) || n.number < 1) return null;
  if (n.__typename !== "Issue" && n.__typename !== "PullRequest") return null;
  const url = `https://github.com/${repo}/${n.__typename === "Issue" ? "issues" : "pull"}/${n.number}`;
  if (n.url.toLowerCase() !== url.toLowerCase()) return null;
  return {
    key: `${repo}#${n.number}`, repo, number: n.number, kind: n.__typename === "PullRequest" ? "pr" : "issue",
    title: n.title, state: n.state, url: n.url, author: n.author?.login ?? null, createdAt: n.createdAt,
    closedAt: n.closedAt ?? null, labels: (n.labels?.nodes ?? []).map((l) => l.name),
    closes: n.closes ?? [],
  };
}

// A seed must be present both in the public archive and in the verified cache snapshot.
const db = new DatabaseSync(path.join(process.cwd(), "data/public.db"), { readOnly: true });
const authored = (db.prepare(
  "SELECT DISTINCT number FROM contributions WHERE repo = ? AND type = 'issue' AND visibility = 'public' AND number IS NOT NULL",
).all(repoArg) as { number: number }[]).map((r) => r.number);
const involvement = new Map<string, { comments: number; reviews: number; authored: boolean }>();
for (const r of db.prepare(
  "SELECT repo, number, type, count(*) AS n FROM contributions WHERE visibility = 'public' AND number IS NOT NULL GROUP BY repo, number, type",
).all() as Row[]) {
  const k = threadKey(r.repo, r.number);
  const v = involvement.get(k) ?? { comments: 0, reviews: 0, authored: false };
  if (r.type === "comment" || r.type === "review_comment") v.comments += r.n;
  if (r.type === "review") v.reviews += r.n;
  if (r.type === "issue" || r.type === "pull_request") v.authored = true;
  involvement.set(k, v);
}

const cacheFile = path.join(process.cwd(), "data/work-map-cache", `${owner.toLowerCase()}__${name.toLowerCase()}.json`);
const snapshot: { version: number; archiveSeeds: string[]; threads: Record<string, GNode> } = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
if (snapshot.version !== 1) throw new Error("unsupported work-map cache version");
const publicThreads = new Map<string, Thread>();
for (const [key, raw] of Object.entries(snapshot.threads)) {
  const thread = toThread(raw);
  if (thread && key === threadKey(thread.repo, thread.number)) publicThreads.set(key, thread);
}
const seeds = new Set(snapshot.archiveSeeds);
const tracked = authored.flatMap((number) => {
  const key = threadKey(repoArg, number);
  const thread = publicThreads.get(key);
  if (!thread || !seeds.has(key) || thread.kind !== "issue" || thread.author !== author) return [];
  return [{ thread, refs: (snapshot.threads[key].refs ?? []).filter((ref) => ref !== key) }];
});
const threads = new Map<string, Thread>();
const workstreams = tracked.flatMap(({ thread, refs }) => {
  const publicRefs = [...new Set(refs.flatMap((r) => {
    const child = publicThreads.get(r);
    if (!child) return [];
    return [child.key];
  }))];
  const ws = classifyWorkstream(thread.title, publicRefs.length);
  if (!ws) return [];
  for (const key of publicRefs) {
    const child = publicThreads.get(key.toLowerCase());
    if (child) threads.set(key, child);
  }
  const targets = publicRefs.flatMap((key) => publicThreads.get(key.toLowerCase())?.closes ?? []);
  const refsWithClosingTargets = new Set(publicRefs);
  for (const target of targets) {
    const closed = publicThreads.get(target);
    if (closed && closed.key !== thread.key) {
      threads.set(closed.key, closed);
      refsWithClosingTargets.add(closed.key);
    }
  }
  return [{ ...thread, ws, refs: [...refsWithClosingTargets], explicitRefs: publicRefs }];
});
if (!workstreams.length) throw new Error(`no workstreams found for ${author} in ${repoArg}; refusing to publish an empty map`);
for (const w of workstreams) threads.set(w.key, w);

// Verified upstream landings (data/upstream-landings.json): our commits that reached main, keyed by the PRs they came from.
type LandingRow = { sha: string; url: string; title: string; at: string; landing: string; sourcePRs?: number[]; landingPR?: number };
const landingsFile = path.join(process.cwd(), "data/upstream-landings.json");
const landingsDoc = fs.existsSync(landingsFile) ? JSON.parse(fs.readFileSync(landingsFile, "utf8")) : null;
const landingRows: LandingRow[] = landingsDoc?.repositories?.[repoArg]?.commits ?? [];
const landedBy = new Map<string, LandingRow[]>();
for (const l of landingRows) for (const n of new Set([...(l.sourcePRs ?? []), ...(l.landingPR ? [l.landingPR] : [])])) {
  const k = `${repoArg}#${n}`;
  landedBy.set(k, [...(landedBy.get(k) ?? []), l]);
}
const landedOf = (k: string) => (landedBy.get(k) ?? []).map((l) => ({ sha: l.sha.slice(0, 10), url: l.url, title: l.title, at: l.at, how: l.landing }));

// 3. Graph. Top level: one card per workstream; edges where workstreams track each other or share threads.
const wsKeys = new Set(workstreams.map((w) => w.key));
const nodes = workstreams.map((w) => {
  const kids = w.refs.map((k) => threads.get(k)).filter(Boolean) as Thread[];
  const count = (f: (t: Thread) => boolean) => kids.filter(f).length;
  const inv = involvement.get(w.key.toLowerCase());
  return {
    id: w.key, type: "workstream", kind: w.ws.kind, title: w.title, state: w.state, url: w.url, createdAt: w.createdAt,
    closedAt: w.closedAt, labels: w.labels,
    stats: {
      tracked: kids.length, open: count((t) => t.state === "OPEN"), closed: count((t) => t.state === "CLOSED"),
      merged: count((t) => t.state === "MERGED"), prs: count((t) => t.kind === "pr"), issues: count((t) => t.kind === "issue"),
      ours: count((t) => t.author === author), ourComments: kids.reduce((a, t) => a + (involvement.get(t.key.toLowerCase())?.comments ?? 0), 0) + (inv?.comments ?? 0),
      landed: new Set(kids.flatMap((t) => landedOf(t.key).map((l) => l.sha))).size,
    },
    children: kids.map((t) => ({
      id: t.key, kind: t.kind, title: t.title, state: t.state, url: t.url, author: t.author, labels: t.labels.slice(0, 6),
      ours: t.author === author, comments: involvement.get(t.key.toLowerCase())?.comments ?? 0, reviews: involvement.get(t.key.toLowerCase())?.reviews ?? 0,
      closes: (t.closes ?? []).flatMap((c) => {
        const target = publicThreads.get(c);
        return target && threads.has(target.key) ? [target.key] : [];
      }), workstream: wsKeys.has(t.key), landed: landedOf(t.key),
    })),
  };
});
const edges: { id: string; source: string; target: string; kind: string; weight: number }[] = [];
for (const w of workstreams) for (const r of w.explicitRefs) if (wsKeys.has(r)) edges.push({ id: `${w.key}->${r}`, source: w.key, target: r, kind: "tracks", weight: 1 });
for (let i = 0; i < workstreams.length; i++) for (let j = i + 1; j < workstreams.length; j++) {
  const a = new Set(workstreams[i].explicitRefs);
  const shared = workstreams[j].explicitRefs.filter((k) => a.has(k) && !wsKeys.has(k)).length;
  if (shared) edges.push({ id: `${workstreams[i].key}~${workstreams[j].key}`, source: workstreams[i].key, target: workstreams[j].key, kind: "shares", weight: shared });
}

// 4. Layout, precomputed for both views so the TV and the web page draw the same picture.
const W = 300, H = 132;
const items = nodes.map((n) => ({ id: n.id, kind: n.kind, state: n.state, tracked: n.stats.tracked }));
const layouts = { active: laneLayout(items.filter((i) => i.state === "OPEN")), all: laneLayout(items) };

const graph = {
  schema: "gh-contrib-archive.work-graph.v1",
  repo: repoArg, author, generatedAt: new Date().toISOString(),
  kinds: WORKSTREAM_KINDS,
  totals: {
    workstreams: nodes.length, active: nodes.filter((n) => n.state === "OPEN").length,
    threads: new Set(nodes.flatMap((n) => [n.id, ...n.children.map((c) => c.id)])).size,
    landedCommits: landingRows.length, landingsVerifiedOn: landingsDoc?.verifiedOn ?? null,
    landedInWorkstreams: new Set(nodes.flatMap((n) => n.children.flatMap((c) => c.landed.map((l) => l.sha)))).size,
  },
  size: { w: W, h: H },
  layouts,
  nodes,
  edges,
};
const outDir = path.join(process.cwd(), "public/graph");
fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, `${owner}__${name}.json`);
fs.writeFileSync(file, JSON.stringify(graph));
console.log(JSON.stringify({ file, ...graph.totals, edges: edges.length }));
