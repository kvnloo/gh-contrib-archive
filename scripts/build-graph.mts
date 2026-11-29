// Build the public work graph for one upstream repo: workstreams (our tracker / wave / RFC issues), the threads each
// one tracks, PR -> issue closing links, and our involvement per thread from data/public.db.
//
//   GH_TOKEN=... npx tsx scripts/build-graph.ts NousResearch/hermes-agent [--author kvnloo]
//
// Writes public/graph/<owner>__<repo>.json. Public data only: every thread is fetched live and dropped unless its
// repository is public. The swimlane layout (lib/work-graph.ts) is precomputed so the web page and the TV match.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { classifyWorkstream, extractRefs, laneLayout, type Ref, WORKSTREAM_KINDS } from "../lib/work-graph.ts";

const [repoArg, ...rest] = process.argv.slice(2);
if (!repoArg || !repoArg.includes("/")) throw new Error("usage: build-graph.ts OWNER/REPO [--author LOGIN]");
const author = rest[rest.indexOf("--author") + 1] && rest.includes("--author") ? rest[rest.indexOf("--author") + 1] : "kvnloo";
const [owner, name] = repoArg.split("/");
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
if (!token) throw new Error("GH_TOKEN or GITHUB_TOKEN is required");

type Thread = {
  key: string; repo: string; number: number; kind: "issue" | "pr"; title: string; state: string; url: string;
  author: string | null; createdAt: string; closedAt: string | null; labels: string[]; body?: string;
  closes?: string[]; mergedBy?: string | null; isPrivate?: boolean;
};

async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { authorization: `bearer ${token}`, "content-type": "application/json", "user-agent": "gh-contrib-archive" },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status >= 500 && attempt < 4) { await new Promise((r) => setTimeout(r, 2000 * (attempt + 1))); continue; }
    const json = (await res.json()) as { data?: T; errors?: unknown };
    if (!json.data) throw new Error(`GraphQL ${res.status}: ${JSON.stringify(json.errors).slice(0, 400)}`);
    return json.data;
  }
}

const FIELDS = `__typename
  ... on Issue { number title state url createdAt closedAt author { login } labels(first: 12) { nodes { name } } repository { nameWithOwner isPrivate } }
  ... on PullRequest { number title state url createdAt closedAt author { login } mergedBy { login }
      labels(first: 12) { nodes { name } } repository { nameWithOwner isPrivate }
      closingIssuesReferences(first: 10) { nodes { number repository { nameWithOwner } } } }`;

type GNode = {
  __typename: string; number: number; title: string; state: string; url: string; createdAt: string; closedAt?: string | null;
  author?: { login: string } | null; mergedBy?: { login: string } | null; body?: string;
  labels?: { nodes: { name: string }[] }; repository?: { nameWithOwner: string; isPrivate: boolean };
  closingIssuesReferences?: { nodes: { number: number; repository: { nameWithOwner: string } }[] };
};
type Row = { repo: string; number: number; type: string; n: number };

function toThread(n: GNode | null | undefined, withBody = false): Thread | null {
  if (!n || !n.repository || n.repository.isPrivate) return null;
  const repo = n.repository.nameWithOwner;
  return {
    key: `${repo}#${n.number}`, repo, number: n.number, kind: n.__typename === "PullRequest" ? "pr" : "issue",
    title: n.title, state: n.state, url: n.url, author: n.author?.login ?? null, createdAt: n.createdAt,
    closedAt: n.closedAt ?? null, labels: (n.labels?.nodes ?? []).map((l) => l.name),
    mergedBy: n.mergedBy?.login ?? null, body: withBody ? n.body ?? "" : undefined,
    closes: (n.closingIssuesReferences?.nodes ?? []).map((c) => `${c.repository.nameWithOwner}#${c.number}`),
  };
}

// 1. Candidate workstreams: every issue we authored in the repo (public.db lists them; bodies come live).
const db = new DatabaseSync(path.join(process.cwd(), "data/public.db"), { readOnly: true });
const authored = (db.prepare(
  "SELECT DISTINCT number FROM contributions WHERE repo = ? AND type = 'issue' AND visibility = 'public' AND number IS NOT NULL",
).all(repoArg) as { number: number }[]).map((r) => r.number);
const involvement = new Map<string, { comments: number; reviews: number; authored: boolean }>();
for (const r of db.prepare(
  "SELECT repo, number, type, count(*) AS n FROM contributions WHERE visibility = 'public' AND number IS NOT NULL GROUP BY repo, number, type",
).all() as Row[]) {
  const k = `${r.repo}#${r.number}`;
  const v = involvement.get(k) ?? { comments: 0, reviews: 0, authored: false };
  if (r.type === "comment" || r.type === "review_comment") v.comments += r.n;
  if (r.type === "review") v.reviews += r.n;
  if (r.type === "issue" || r.type === "pull_request") v.authored = true;
  involvement.set(k, v);
}

async function fetchThreads(refs: Ref[], withBody = false): Promise<Map<string, Thread>> {
  const out = new Map<string, Thread>();
  const uniq = [...new Map(refs.map((r) => [`${r.repo}#${r.number}`, r])).values()];
  for (let i = 0; i < uniq.length; i += 40) {
    const chunk = uniq.slice(i, i + 40);
    const q = "query {" + chunk.map((r, j) => {
      const [o, n] = r.repo.split("/");
      return `t${j}: repository(owner: ${JSON.stringify(o)}, name: ${JSON.stringify(n)}) { issueOrPullRequest(number: ${r.number}) { ${FIELDS}${withBody ? " ... on Issue { body } ... on PullRequest { body }" : ""} } }`;
    }).join("\n") + "}";
    // A failed batch fails the build: a map that silently dropped 40 threads would look complete and be wrong.
    const data = await gql<Record<string, { issueOrPullRequest: GNode | null } | null>>(q);
    chunk.forEach((_, j) => { const t = toThread(data[`t${j}`]?.issueOrPullRequest, withBody); if (t) out.set(t.key, t); });
    process.stderr.write(`\rthreads ${Math.min(i + 40, uniq.length)}/${uniq.length}`);
  }
  process.stderr.write("\n");
  return out;
}

const candidates = await fetchThreads(authored.map((number) => ({ repo: repoArg, number })), true);
const workstreams: (Thread & { ws: ReturnType<typeof classifyWorkstream>; refs: string[] })[] = [];
for (const t of candidates.values()) {
  if (t.author !== author) continue;
  const refs = extractRefs(t.body ?? "", repoArg).map((r) => `${r.repo}#${r.number}`).filter((k) => k !== t.key);
  const ws = classifyWorkstream(t.title, refs.length);
  if (ws) workstreams.push({ ...t, ws, refs: [...new Set(refs)] });
}

if (!workstreams.length) throw new Error(`no workstreams found for ${author} in ${repoArg} (${authored.length} authored issues in data/public.db); refusing to publish an empty map`);

// 2. Every thread a workstream tracks, plus the issues those PRs close.
const childRefs = workstreams.flatMap((w) => w.refs).map((k) => ({ repo: k.split("#")[0], number: +k.split("#")[1] }));
const threads = await fetchThreads(childRefs);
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
  const inv = involvement.get(w.key);
  return {
    id: w.key, type: "workstream", kind: w.ws!.kind, title: w.title, state: w.state, url: w.url, createdAt: w.createdAt,
    closedAt: w.closedAt, labels: w.labels,
    stats: {
      tracked: kids.length, open: count((t) => t.state === "OPEN"), closed: count((t) => t.state === "CLOSED"),
      merged: count((t) => t.state === "MERGED"), prs: count((t) => t.kind === "pr"), issues: count((t) => t.kind === "issue"),
      ours: count((t) => t.author === author), ourComments: kids.reduce((a, t) => a + (involvement.get(t.key)?.comments ?? 0), 0) + (inv?.comments ?? 0),
      private_dropped: w.refs.length - kids.length,
      landed: new Set(kids.flatMap((t) => landedOf(t.key).map((l) => l.sha))).size,
    },
    children: kids.map((t) => ({
      id: t.key, kind: t.kind, title: t.title, state: t.state, url: t.url, author: t.author, labels: t.labels.slice(0, 6),
      ours: t.author === author, comments: involvement.get(t.key)?.comments ?? 0, reviews: involvement.get(t.key)?.reviews ?? 0,
      closes: (t.closes ?? []).filter((c) => threads.has(c)), workstream: wsKeys.has(t.key), landed: landedOf(t.key),
    })),
  };
});
const edges: { id: string; source: string; target: string; kind: string; weight: number }[] = [];
for (const w of workstreams) for (const r of w.refs) if (wsKeys.has(r)) edges.push({ id: `${w.key}->${r}`, source: w.key, target: r, kind: "tracks", weight: 1 });
for (let i = 0; i < workstreams.length; i++) for (let j = i + 1; j < workstreams.length; j++) {
  const a = new Set(workstreams[i].refs);
  const shared = workstreams[j].refs.filter((k) => a.has(k) && !wsKeys.has(k)).length;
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
    threads: new Set(nodes.flatMap((n) => n.children.map((c) => c.id))).size,
    privateDropped: nodes.reduce((a, n) => a + n.stats.private_dropped, 0),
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
