import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const repoRoot = process.cwd();

test('Task #38: Overview keeps the shop leaderboard full width until there is room for its action column', () => {
  const source = fs.readFileSync(
    path.join(repoRoot, 'src/app/(admin)/admin/page.tsx'),
    'utf8'
  );

  assert.match(source, /grid grid-cols-1 2xl:grid-cols-3 gap-6/);
  assert.match(
    source,
    /min-w-0 2xl:col-span-2 rounded-3xl border border-slate-800 bg-slate-900 p-5 space-y-4/
  );
  assert.match(
    source,
    /id: 'action',[\s\S]*?minWidth: '150px',[\s\S]*?Manage Shop/
  );
});
