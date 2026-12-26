import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { evaluateBackup } from './check-backup.mjs';
import { compareFingerprints, hashRows } from './fingerprint.mjs';
import { buildTenantRestoreManifestFromFiles } from './tenant-schema.mjs';
import { validateTenantDump } from './verify-dump.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const prismaDirectory = path.join(root, 'apps/core-api/prisma');
const manifest = buildTenantRestoreManifestFromFiles(
  path.join(prismaDirectory, 'schema.prisma'),
  path.join(prismaDirectory, 'migrations'),
);
const tenantId = '11111111-1111-4111-8111-111111111111';

test('manifest knows the foreign keys that only the migrations declare', () => {
  const signatures = manifest.foreignKeys.map(
    (key) => `${key.childTable}(${key.childColumns})->${key.parentTable} ${key.onDelete}`,
  );
  assert.ok(signatures.includes('users(active_tenant_id,active_site_id)->sites SET NULL'));
  assert.ok(signatures.includes('vehicles(tenant_id,location_id)->storage_locations RESTRICT'));
});

/** A psql stand-in: 3 MB per COPY, so an in-memory 1 MB pipe limit would fail the export. */
const FAKE_PSQL = `#!/usr/bin/env node
const sql = process.argv[process.argv.indexOf('-c') + 1];
if (sql.includes('information_schema.columns')) {
  process.stdout.write(sql.includes("is_generated = 'NEVER'") ? 'id\\n' : 'id\\ngenerated_column\\n');
} else if (sql.includes('NOT EXISTS')) {
  process.stdout.write('0\\n');
} else {
  process.stdout.write('x'.repeat(3 * 1024 * 1024 / (sql.includes('"catalog_items"') ? 1 : 1024)) + '\\n');
}
`;

test('export writes large tables, skips generated columns and keeps the users selection', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-export-'));
  try {
    fs.writeFileSync(path.join(directory, 'psql'), FAKE_PSQL, { mode: 0o755 });
    const output = path.join(directory, 'dump.sql');
    const result = spawnSync(
      process.execPath,
      [path.join(import.meta.dirname, 'export-tenant-data.mjs'), 'postgresql://fake', tenantId, output],
      { encoding: 'utf8', env: { ...process.env, PATH: `${directory}${path.delimiter}${process.env.PATH}` } },
    );
    assert.equal(result.status, 0, result.stderr);

    const dump = fs.readFileSync(output, 'utf8');
    assert.ok(dump.length > 3 * 1024 * 1024);
    assert.ok(!dump.includes('generated_column'));
    assert.match(dump, /UPDATE public\."users" AS target SET "active_tenant_id".*target\."active_tenant_id" IS NULL;/);
    assert.doesNotThrow(() => validateTenantDump(dump, tenantId, manifest));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('fingerprint ignores row order and names every difference', () => {
  assert.equal(hashRows('b\na\n'), hashRows('a\nb\n'));
  assert.notEqual(hashRows('a\n'), hashRows('b\n'));
  const before = { totals: { stock_on_hand: '942' }, tables: { payments: '1:a' } };
  assert.deepEqual(compareFingerprints(before, before), []);
  assert.deepEqual(compareFingerprints(before, { totals: { stock_on_hand: '0' }, tables: { payments: '1:a' } }), [
    'totals.stock_on_hand: 942 -> 0',
  ]);
});

test('backup check fails on an empty, stale or unreadable restore point', () => {
  assert.equal(evaluateBackup('2 30\n', 60).status, 'ok');
  for (const output of ['0 30', '2 61', '2 none', '']) {
    assert.equal(evaluateBackup(output, 60).status, 'failed', output);
  }
});
