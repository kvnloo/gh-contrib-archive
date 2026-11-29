// Pure helpers for the work graph (tested in tests/work-graph.test.ts).

export type Ref = { repo: string; number: number };

// Columns of the top-level map, left to right. A workstream is one of our tracker issues.
export const WORKSTREAM_KINDS = [
  { id: "pattern", label: "Recurring failure patterns", blurb: "One convention or shared contract, then a sweep of the bugs it explains." },
  { id: "reliability", label: "Reliability & latency waves", blurb: "Measure, isolate and fix one runtime area end to end." },
  { id: "rfc", label: "RFCs & architecture", blurb: "Design proposals and the slices that carry them." },
  { id: "tracking", label: "Tracking & checklists", blurb: "Long-running feature lanes split into reviewable leaves." },
  { id: "triage", label: "Triage waves", blurb: "Close, dedupe and salvage batches backed by landing evidence." },
] as const;
export type WorkstreamKind = (typeof WORKSTREAM_KINDS)[number]["id"];

const PATTERN = /silent failure|fail loud|fails late|error messages lie|reliability contract|convention|no-silent/i;
const TRIAGE = /close wave|salvage wave|stale duplicate|duplicates|landed[- ]but[- ](still[- ])?open|orphan|re-triage|superseded|review wave/i;
const RELIABILITY = /\bwave\b.*(reliab|resilien|latency|wal|state\.db|gateway|adapter)|reliability|latency|resilience/i;
const RFC = /\brfc\b|\[architecture\]|architecture/i;
const TRACKING = /tracking|checklist|umbrella|roadmap|epic|parity/i;

/** Which column a tracker issue belongs in, or null when it is an ordinary issue. */
export function classifyWorkstream(title: string, refCount: number): { kind: WorkstreamKind } | null {
  if (TRIAGE.test(title)) return { kind: "triage" };
  if (PATTERN.test(title)) return { kind: "pattern" };
  if (RFC.test(title)) return { kind: "rfc" };
  if (RELIABILITY.test(title) && /\bwave\b/i.test(title)) return { kind: "reliability" };
  if (TRACKING.test(title)) return { kind: "tracking" };
  if (/\bwave\b/i.test(title)) return { kind: refCount >= 3 ? "reliability" : "triage" };
  if (refCount >= 5) return { kind: "tracking" };
  return null;
}

/** Issue/PR references in a markdown body: #123, owner/repo#123 and full GitHub URLs. Code is skipped. */
export function extractRefs(body: string, defaultRepo: string): Ref[] {
  const text = body.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");
  const out: Ref[] = [];
  const url = /https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)/g;
  const full = /(?<![\w/.-])([\w.-]+\/[\w.-]+)#(\d+)\b/g;
  const bare = /(?<![\w/#&.-])#(\d{2,7})\b/g;
  let m: RegExpExecArray | null;
  const stripped = text.replace(url, (_, repo, n) => { out.push({ repo, number: +n }); return " "; });
  const rest = stripped.replace(full, (_, repo, n) => { out.push({ repo, number: +n }); return " "; });
  while ((m = bare.exec(rest))) out.push({ repo: defaultRepo, number: +m[1] });
  return out;
}
