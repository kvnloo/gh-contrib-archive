import fs from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import WorkGraph from "@/components/WorkGraph";

const GRAPH_DIR = path.join(process.cwd(), "public/graph");

export function generateStaticParams() {
  if (!fs.existsSync(GRAPH_DIR)) return [{ owner: "NousResearch", repo: "hermes-agent" }];
  return fs.readdirSync(GRAPH_DIR).filter((f) => f.endsWith(".json")).map((f) => {
    const [owner, repo] = f.replace(/\.json$/, "").split("__");
    return { owner, repo };
  });
}

export async function generateMetadata({ params }: { params: Promise<{ owner: string; repo: string }> }): Promise<Metadata> {
  const { owner, repo } = await params;
  return {
    title: `Work map · ${owner}/${repo} · @kvnloo`,
    description: `Every workstream @kvnloo runs on ${owner}/${repo}: recurring failure patterns, reliability waves, RFCs and triage waves, with the issues and PRs each one tracks.`,
  };
}

export default async function WorkPage({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await params;
  return <WorkGraph owner={owner} repo={repo} />;
}
