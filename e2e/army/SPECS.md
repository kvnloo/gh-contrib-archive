# Site requirements the tester army checks

These are the owner's requirements for each public site, paraphrased from his own requests (Sep–Nov 2026). The
source quotes live in a private notebook; this file holds only what's needed to test the sites. Every journey in
`journeys.mjs` names one row here. A requirement with no journey yet is listed as **untested**.

## gh-contrib-archive — https://kvnloo.github.io/gh-contrib-archive/

| id | requirement | first asked | journey |
|---|---|---|---|
| GCA-1 fresh | One place to see all my GitHub work, kept in sync on the remote (incremental, never regenerated) and up to date with recent comments. | 2026-09-28 | `ledger-fresh` (newest visible date ≤ 3 days old) |
| GCA-2 headline | The headline counts all contributions (1000+), not a commit count. | 2026-11-04 | `headline-all-contributions` |
| GCA-3 per-repo query | Query my contributions to a single repo. | 2026-10-23 | `filter-by-repo` |
| GCA-4 privacy | Private work is counted, never opened: no title, repo, URL or SHA. | 2026-09-11 (repo) | `private-never-opened` |
| GCA-5 featured repos | A featured section of my top pinned OSS repos. Clicking one opens my in-progress and past work for that repo, themed like that project's own site (Hermes, Cua, OMP…), with good attention management. | 2026-11-04 | `featured-repo-drilldown` (expected to fail until built) |
| GCA-6 worlds | Five graph worlds, keys 1–5. | README | `worlds-keys` (desktop, tablet) |
| GCA-7 mobile-first | The archive and the worlds work on a phone. | #13 | `worlds-touch` (phone) + overflow / touch-target sweeps |
| GCA-8 work graph | One link shows all Hermes upstream work: workstreams, recurring failure patterns, and a dependency graph of issues, comments, PRs and salvage add-on commits. | 2026-11-28 | **untested** (not built) |
| GCA-9 cached API | Agents read the archive's cached data instead of spending live GitHub API calls. | 2026-11-03 | **untested** (not a page) |
| GCA-10 local copy | A safe way to download the archive locally. | 2026-09-28 | **untested** (`scripts/pull-public.sh`) |

## hermes-maintainer — https://kvnloo.github.io/hermes-maintainer/

| id | requirement | first asked | journey |
|---|---|---|---|
| HM-1 graph | The maintainer flow works when used, not just HTTP 200: the graph renders. | 2026-11-04 | `graph-renders` |
| HM-2 filters | Filters change what is shown. | 2026-11-04 | `filters-change-view` |
| HM-3 theme | The Hermes theme picker works. | 2026-11-04 | `theme-switch` |
| HM-4 campaigns | Campaigns can be opened and show detail. | 2026-11-04 | `campaign-detail` |
| HM-5 seed label | Seed/audit data is labelled as seed, not shown as the live backlog. | 2026-11-04 | `seed-labelled` |
| HM-6 llms.txt | Agents can start from `llms.txt`. | README | `llms-txt` |
| HM-7 contributors | Anyone who wants to contribute to Hermes sees the top contributors, what they're working on and the repo's biggest priorities. | 2026-11-28 | **untested** (in open PRs #28–#31) |

All sites, every page, phone (390), tablet (768) and desktop (1440): HTTP status, console and page errors, failed
requests, blank frames, horizontal overflow, touch targets under 24 px (phone), page weight over 5 MB, broken links
and no-op controls.
