"use client";

import { useEffect, useMemo, useState } from "react";
import { Background, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps, type ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { publicAssetPath } from "@/lib/public-path";
import { laneLayout } from "@/lib/work-graph";

type Child = { id: string; kind: "issue" | "pr"; title: string; state: string; url: string; author: string | null; labels: string[];
  ours: boolean; comments: number; reviews: number; closes: string[]; workstream: boolean;
  landed: { sha: string; url: string; title: string; at: string; how: string }[] };
type WS = { id: string; type: "workstream"; kind: string; title: string; state: string; url: string; createdAt: string; closedAt: string | null;
  labels: string[];
  stats: { tracked: number; open: number; closed: number; merged: number; prs: number; issues: number; ours: number; ourComments: number; private_dropped: number; landed: number };
  children: Child[] };
type Graph = { repo: string; author: string; generatedAt: string; size: { w: number; h: number };
  kinds: { id: string; label: string; blurb: string }[];
  totals: { workstreams: number; active: number; threads: number; privateDropped: number; landedCommits: number; landingsVerifiedOn: string | null; landedInWorkstreams: number };
  nodes: WS[]; edges: { id: string; source: string; target: string; kind: string; weight: number }[] };

const KIND_COLOR: Record<string, string> = { pattern: "#f472b6", reliability: "#38bdf8", rfc: "#a78bfa", tracking: "#facc15", triage: "#34d399" };
const STATE_COLOR: Record<string, string> = { OPEN: "#22c55e", MERGED: "#a855f7", CLOSED: "#71717a" };

function shortTitle(t: string) {
  return t.replace(/^\[(Wave|Feature|Bug|UX|Architecture|RFC)\]:?\s*/i, "").replace(/^(RFC|Wave):\s*/i, "");
}

function WorkstreamCard({ data }: NodeProps<Node<{ ws: WS; dim: boolean; selected: boolean }>>) {
  return (
    <>
      <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-0 !bg-zinc-600" />
      <Handle type="source" position={Position.Right} className="!h-2 !w-2 !border-0 !bg-zinc-600" />
      <CardBody {...data} />
    </>
  );
}

function CardBody({ ws, dim = false, selected = false, fluid = false }: { ws: WS; dim?: boolean; selected?: boolean; fluid?: boolean }) {
  const s = ws.stats;
  const total = Math.max(1, s.open + s.merged + s.closed);
  const color = KIND_COLOR[ws.kind] ?? "#a1a1aa";
  return (
    <div className={`${fluid ? "w-full pb-2" : "h-[132px] w-[300px]"} overflow-hidden rounded-xl bg-zinc-900/95 text-left shadow-lg ring-1 ring-zinc-800 transition-opacity`}
      style={{ opacity: dim ? 0.25 : 1, borderTop: `4px solid ${color}`, outline: selected ? `2px solid ${color}` : undefined, outlineOffset: 2 }}>
      <div className="flex items-center gap-2 px-3 pt-2 text-[11px] text-zinc-400">
        <span className="rounded-full px-1.5 py-px font-medium text-zinc-950" style={{ background: STATE_COLOR[ws.state] ?? "#a1a1aa" }}>{ws.state === "OPEN" ? "active" : "done"}</span>
        <span>#{ws.id.split("#")[1]}</span>
        <span className="ml-auto">{ws.createdAt.slice(0, 10)}</span>
      </div>
      <div className="line-clamp-2 px-3 pt-1 text-[13px] font-medium leading-snug text-zinc-100">{shortTitle(ws.title)}</div>
      <div className="mx-3 mt-2 flex h-1.5 overflow-hidden rounded-full bg-zinc-800" title={`${s.open} open · ${s.merged} merged · ${s.closed} closed`}>
        <div style={{ width: `${(s.merged / total) * 100}%`, background: STATE_COLOR.MERGED }} />
        <div style={{ width: `${(s.closed / total) * 100}%`, background: STATE_COLOR.CLOSED }} />
        <div style={{ width: `${(s.open / total) * 100}%`, background: STATE_COLOR.OPEN }} />
      </div>
      <div className="flex gap-3 px-3 pt-1.5 text-[11px] text-zinc-400">
        <span><b className="text-zinc-200">{s.tracked}</b> tracked</span>
        <span><b className="text-zinc-200">{s.open}</b> open</span>
        <span><b className="text-zinc-200">{s.prs}</b> PRs</span>
        <span><b className="text-zinc-200">{s.ourComments}</b> our comments</span>
        {s.landed > 0 && <span className="text-violet-300"><b>{s.landed}</b> landed</span>}
      </div>
    </div>
  );
}

function LaneNode({ data }: NodeProps<Node<{ label: string; blurb: string; color: string; count: number; w: number; h: number }>>) {
  return (
    <div className="select-none rounded-2xl" style={{ width: data.w, height: data.h, background: `${data.color}0d`, border: `1px solid ${data.color}33` }}>
      <div className="px-5 pt-3 text-sm font-semibold uppercase tracking-wider" style={{ color: data.color }}>{data.label} · {data.count}</div>
      <div className="px-5 pt-0.5 text-xs leading-snug text-zinc-400">{data.blurb}</div>
    </div>
  );
}

const nodeTypes = { workstream: WorkstreamCard, lane: LaneNode };

export default function WorkGraph({ owner, repo }: { owner: string; repo: string }) {
  const [graph, setGraph] = useState<Graph | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeOnly, setActiveOnly] = useState(true);
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const [view, setView] = useState<"map" | "list">("map");
  const [flow, setFlow] = useState<ReactFlowInstance | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    setView(params.get("view") === "list" || (params.get("view") !== "map" && window.innerWidth < 768) ? "list" : "map");
    if (params.get("focus")) setFocus(params.get("focus"));
    if (params.get("all") === "1") setActiveOnly(false);
    fetch(publicAssetPath(`graph/${owner}__${repo}.json`))
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setGraph, (e) => setError(String(e)));
  }, [owner, repo]);

  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (focus) p.set("focus", focus); else p.delete("focus");
    if (!activeOnly) p.set("all", "1"); else p.delete("all");
    p.set("view", view);
    history.replaceState(null, "", `${location.pathname}${p.toString() ? "?" + p : ""}`);
  }, [focus, activeOnly, view]);

  const { nodes, edges, selected, visible, layout, startIds, match } = useMemo(() => {
    const none = { nodes: [] as Node[], edges: [] as Edge[], selected: null as WS | null, visible: [] as WS[], layout: null as ReturnType<typeof laneLayout> | null, startIds: [] as { id: string }[], match: (n: WS) => !!n };
    if (!graph) return none;
    const q = query.trim().toLowerCase();
    const visible = graph.nodes.filter((n) => (!activeOnly || n.state === "OPEN"));
    const vis = new Set(visible.map((n) => n.id));
    const match = (n: WS) => !q || n.title.toLowerCase().includes(q) || n.children.some((c) => c.title.toLowerCase().includes(q) || c.id.includes(q));
    const neighbours = new Set<string>();
    if (focus) for (const e of graph.edges) { if (e.source === focus) neighbours.add(e.target); if (e.target === focus) neighbours.add(e.source); }
    const layout = laneLayout(visible.map((n) => ({ id: n.id, kind: n.kind, state: n.state, tracked: n.stats.tracked })));
    const headers: Node[] = layout.lanes.map((l) => {
      const k = graph.kinds.find((x) => x.id === l.id)!;
      return { id: `lane:${l.id}`, type: "lane", position: { x: l.x, y: l.y }, draggable: false, selectable: false, zIndex: -1,
        data: { label: k.label, blurb: k.blurb, color: KIND_COLOR[k.id], count: l.count, w: l.w, h: l.h } };
    });
    // First view: the lanes that fit in about 1400px, starting with recurring failure patterns, at a readable zoom.
    const startLanes = new Set<string>();
    for (const l of layout.lanes) if (!startLanes.size || l.x + l.w <= 1400) startLanes.add(l.id);
    const startIds = headers.filter((h) => startLanes.has(h.id.slice(5))).map((h) => ({ id: h.id }));
    const cards: Node[] = visible.map((n) => ({
      id: n.id, type: "workstream", position: layout.positions[n.id],
      data: { ws: n, selected: n.id === focus, dim: (!!q && !match(n)) || (!!focus && n.id !== focus && !neighbours.has(n.id)) },
    }));
    const es: Edge[] = graph.edges.filter((e) => vis.has(e.source) && vis.has(e.target)).map((e) => ({
      id: e.id, source: e.source, target: e.target, animated: e.kind === "tracks",
      label: e.kind === "shares" ? `${e.weight} shared` : "tracks",
      style: { stroke: e.kind === "tracks" ? "#e4e4e7" : "#52525b", strokeWidth: Math.min(4, 1 + e.weight / 2), opacity: focus && e.source !== focus && e.target !== focus ? 0.15 : 0.8 },
      labelStyle: { fill: "#a1a1aa", fontSize: 10 }, labelBgStyle: { fill: "#09090b" },
    }));
    return { nodes: [...headers, ...cards], edges: es, selected: graph.nodes.find((n) => n.id === focus) ?? null, visible, layout, startIds, match };
  }, [graph, activeOnly, query, focus]);

  // Selecting a workstream (or opening a ?focus= link) pans the map to it.
  useEffect(() => {
    if (!flow || !focus || !graph || view !== "map") return;
    // Centre on the workstream itself at reading zoom; its linked workstreams stay lit, the rest dim.
    const ids = new Set([focus]);
    const shown = new Set(graph.nodes.filter((n) => !activeOnly || n.state === "OPEN").map((n) => n.id));
    const present = [...ids].filter((id) => shown.has(id)).map((id) => ({ id }));
    // Wait a frame so a freshly mounted map has measured its nodes.
    if (present.length) requestAnimationFrame(() => flow.fitView({ nodes: present, padding: 1.2, maxZoom: 0.9, minZoom: 0.5, duration: 400 }));
  }, [flow, focus, graph, view, activeOnly]);

  if (error) return <main className="p-6 text-zinc-300">No work map for {owner}/{repo} yet ({error}).</main>;
  if (!graph) return <main className="p-6 text-zinc-400">Loading the work map…</main>;

  return (
    <main className="flex h-[calc(100dvh-69px)] flex-col bg-zinc-950 text-zinc-100">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-zinc-800 px-4 py-3">
        <div>
          <h1 className="text-base font-semibold sm:text-lg">Work map · <a className="text-sky-300 hover:underline" href={`https://github.com/${graph.repo}`}>{graph.repo}</a></h1>
          <p className="text-xs text-zinc-400">
            {graph.totals.active} active of {graph.totals.workstreams} workstreams by @{graph.author} · {graph.totals.threads} issues and PRs tracked · {graph.totals.landedCommits} of our commits verified on main{graph.totals.landingsVerifiedOn ? ` (as of ${graph.totals.landingsVerifiedOn})` : ""} · updated {graph.generatedAt.slice(0, 10)}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="find a workstream, issue or #number"
            className="min-h-11 w-full rounded-md bg-zinc-900 px-3 text-base ring-1 ring-zinc-800 sm:w-56 sm:text-sm" />
          <div className="flex overflow-hidden rounded-md ring-1 ring-zinc-700" role="group" aria-label="View">
            <button type="button" onClick={() => setView("map")} className={`min-h-11 px-3 text-sm ${view === "map" ? "bg-zinc-100 text-zinc-950" : "text-zinc-300"}`}>Map</button>
            <button type="button" onClick={() => setView("list")} className={`min-h-11 px-3 text-sm ${view === "list" ? "bg-zinc-100 text-zinc-950" : "text-zinc-300"}`}>List</button>
          </div>
          <div className="flex overflow-hidden rounded-md ring-1 ring-zinc-700" role="group" aria-label="Show">
            <button type="button" onClick={() => setActiveOnly(true)} className={`min-h-11 px-3 text-sm ${activeOnly ? "bg-zinc-100 text-zinc-950" : "text-zinc-300"}`}>Active</button>
            <button type="button" onClick={() => setActiveOnly(false)} className={`min-h-11 px-3 text-sm ${!activeOnly ? "bg-zinc-100 text-zinc-950" : "text-zinc-300"}`}>All</button>
          </div>
        </div>
      </header>
      <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row">
        {view === "map" ? (
          <div className="min-h-[60dvh] flex-1">
            <ReactFlow key={`${activeOnly}`} nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ nodes: startIds, padding: 0.04, maxZoom: 1 }}
              minZoom={0.1} colorMode="dark" proOptions={{ hideAttribution: true }} nodesConnectable={false} onInit={setFlow}
              onNodeClick={(_, n) => n.type === "workstream" && setFocus(n.id === focus ? null : n.id)} onPaneClick={() => setFocus(null)}>
              <Background color="#27272a" gap={24} />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8">
            {layout?.lanes.map((l) => {
              const k = graph.kinds.find((x) => x.id === l.id)!;
              const items = visible.filter((n) => n.kind === l.id && match(n)).sort((a, b) => (layout.positions[a.id].x - layout.positions[b.id].x) || (layout.positions[a.id].y - layout.positions[b.id].y));
              if (!items.length) return null;
              return (
                <section key={l.id} className="mt-5">
                  <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: KIND_COLOR[l.id] }}>{k.label} · {items.length}</h2>
                  <p className="mt-0.5 text-xs text-zinc-400">{k.blurb}</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {items.map((n) => (
                      <button key={n.id} type="button" onClick={() => setFocus(n.id === focus ? null : n.id)} className="block text-left" aria-label={`Open ${n.title}`}>
                        <CardBody ws={n} selected={n.id === focus} fluid />
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
        {selected && (
          <aside className="max-h-[45dvh] overflow-y-auto border-t border-zinc-800 bg-zinc-950 p-4 lg:max-h-none lg:w-[420px] lg:border-l lg:border-t-0" aria-label="Workstream detail">
            <div className="flex items-start gap-2">
              <a href={selected.url} className="text-sm font-semibold text-zinc-100 hover:underline">{selected.title}</a>
              <button type="button" onClick={() => setFocus(null)} className="ml-auto min-h-11 min-w-11 rounded-md text-zinc-400 ring-1 ring-zinc-800" aria-label="Close detail">✕</button>
            </div>
            <p className="mt-1 text-xs text-zinc-400">{graph.kinds.find((k) => k.id === selected.kind)?.label} · opened {selected.createdAt.slice(0, 10)}{selected.closedAt ? ` · closed ${selected.closedAt.slice(0, 10)}` : ""}</p>
            <ul className="mt-3 space-y-2">
              {selected.children.map((c) => (
                <li key={c.id} className="rounded-md bg-zinc-900 p-2 ring-1 ring-zinc-800">
                  <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                    <span className="rounded px-1 font-medium text-zinc-950" style={{ background: STATE_COLOR[c.state] ?? "#a1a1aa" }}>{c.kind === "pr" ? "PR" : "issue"} {c.state.toLowerCase()}</span>
                    <span>{c.id.startsWith(graph.repo) ? `#${c.id.split("#")[1]}` : c.id}</span>
                    {c.ours && <span className="text-sky-300">ours</span>}
                    {c.workstream && <span className="text-amber-300">workstream</span>}
                    {c.comments + c.reviews > 0 && <span className="ml-auto">{c.comments} comments · {c.reviews} reviews by us</span>}
                  </div>
                  <a href={c.url} className="mt-1 block text-[13px] leading-snug text-zinc-200 hover:underline">{c.title}</a>
                  {c.closes.length > 0 && <div className="mt-1 text-[11px] text-zinc-500">closes {c.closes.map((k) => `#${k.split("#")[1]}`).join(", ")}</div>}
                  {c.landed.map((l) => (
                    <a key={l.sha} href={l.url} className="mt-1 block text-[11px] text-violet-300 hover:underline">landed on main {l.sha} · {l.how.replace(/-/g, " ")} · {l.at.slice(0, 10)}</a>
                  ))}
                </li>
              ))}
              {selected.stats.private_dropped > 0 && <li className="text-[11px] text-zinc-500">{selected.stats.private_dropped} referenced items are not public and are left out.</li>}
            </ul>
          </aside>
        )}
      </div>
    </main>
  );
}
