import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('private-only shared references do not affect the published graph', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'work-map-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'data/work-map-cache'), { recursive: true });
  const db = new DatabaseSync(join(cwd, 'data/public.db'));
  db.exec(`CREATE TABLE contributions(repo TEXT, number INTEGER, type TEXT, visibility TEXT);
    INSERT INTO contributions VALUES ('example/upstream',1,'issue','public'),('example/upstream',2,'issue','public');`);
  db.close();

  const issue = (repo: string, number: number, visibility?: string, refs: string[] = []) => ({
    __typename: 'Issue', number, title: `Tracking wave ${number}`, state: 'OPEN', author: { login: 'tester' },
    url: `https://github.com/${repo}/issues/${number}`, createdAt: '2026-01-01T00:00:00Z', refs,
    repository: { nameWithOwner: repo, visibility },
  });
  const build = fileURLToPath(new URL('../scripts/build-graph.mts', import.meta.url));
  const archiveSeeds = ['example/upstream#1', 'example/upstream#2'];
  function compile(includePrivate: boolean, includePublic: boolean) {
    const hidden = includePrivate ? ['fixture/hidden#3', 'fixture/internal#4', 'fixture/unknown#5', 'fixture/missing#6'] : [];
    const refs = includePublic ? ['example/sibling#7', ...hidden] : hidden;
    const threads = {
      'example/upstream#1': issue('example/upstream', 1, 'PUBLIC', refs),
      'example/upstream#2': issue('example/upstream', 2, 'PUBLIC', refs),
      'fixture/hidden#3': issue('fixture/hidden', 3, 'PRIVATE'),
      'fixture/internal#4': issue('fixture/internal', 4, 'INTERNAL'),
      'fixture/unknown#5': issue('fixture/unknown', 5),
      'example/sibling#7': issue('example/sibling', 7, 'PUBLIC'),
    };
    writeFileSync(join(cwd, 'data/work-map-cache/example__upstream.json'), JSON.stringify({ version: 1, archiveSeeds, threads }));
    const result = spawnSync(process.execPath, [build, 'example/upstream', '--author', 'tester'], { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const { nodes, edges, totals, layouts } = JSON.parse(readFileSync(join(cwd, 'public/graph/example__upstream.json'), 'utf8'));
    return { nodes, edges, totals, layouts };
  }
  const clean = compile(false, false);
  assert.equal(clean.nodes.length, 2);
  assert.equal(clean.edges.length, 0);
  assert.deepEqual(compile(true, false), clean);
  const shared = compile(false, true);
  assert.equal(shared.edges.length, 1);
  assert.equal(shared.edges[0].weight, 1);
  assert.equal(shared.totals.threads, 3);
  assert.deepEqual(compile(true, true), shared);
});
