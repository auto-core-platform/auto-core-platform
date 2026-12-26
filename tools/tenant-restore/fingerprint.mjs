#!/usr/bin/env node
/**
 * AUT-4264: read-only fingerprint of one tenant, to compare a database before and after a restore.
 * It hashes every restore-manifest table and adds the signed-document, stock and financial totals.
 * Output holds counts, sums and hashes only, never row contents.
 *
 *   node tools/tenant-restore/fingerprint.mjs <database_url> <tenant_id>              > before.json
 *   node tools/tenant-restore/fingerprint.mjs --compare before.json after.json
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';

import { buildTenantRestoreManifest, renderExportQuery } from './tenant-schema.mjs';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SCHEMA_PATH = path.resolve(import.meta.dirname, '../../apps/core-api/prisma/schema.prisma');

/** Each query returns one line; `:tenant` is replaced with the validated, quoted tenant id. */
export const TOTAL_QUERIES = {
  issued_invoices: `SELECT count(*) || ' gross=' || coalesce(sum(total_gross), 0) FROM invoices WHERE tenant_id = :tenant AND status <> 'DRAFT'`,
  payments: `SELECT count(*) || ' amount=' || coalesce(sum(amount), 0) FROM payments WHERE tenant_id = :tenant`,
  stock_on_hand: `SELECT coalesce(sum(quantity_on_hand), 0) FROM inventory_stocks WHERE tenant_id = :tenant`,
  stock_ledger: `SELECT count(*) || ' sum=' || coalesce(sum(quantity), 0) FROM inventory_transactions WHERE tenant_id = :tenant`,
  signed_documents: `SELECT count(*) || ' ' || md5(coalesce(string_agg(document_sha256 || coalesce(signed_pdf_sha256, '') || coalesce(evidence_sha256, ''), ',' ORDER BY id), '')) FROM signature_requests WHERE tenant_id = :tenant AND signed_at IS NOT NULL`,
  archived_invoice_pdfs: `SELECT count(*) || ' ' || md5(coalesce(string_agg(pdf_archive_sha256, ',' ORDER BY id), '')) FROM invoices WHERE tenant_id = :tenant AND pdf_archive_sha256 IS NOT NULL`,
};

/**
 * Columns a database trigger stamps again on insert, so a correct restore changes them.
 * `catalog_items.revision` is the optimistic-concurrency stamp: stale editors must conflict after a restore.
 */
export const RESTAMPED_COLUMNS = { catalog_items: ['revision'] };

/** Order-independent: a restore may return the same rows in another physical order. */
export function hashRows(csv) {
  const lines = csv.split('\n').filter(Boolean).sort();
  return `${lines.length}:${createHash('sha256').update(lines.join('\n')).digest('hex')}`;
}

/** Names of the sections and keys that differ; an empty list means the two fingerprints are equal. */
export function compareFingerprints(before, after) {
  return ['totals', 'tables'].flatMap((section) => {
    const keys = new Set([...Object.keys(before[section]), ...Object.keys(after[section])]);
    return [...keys]
      .filter((key) => before[section][key] !== after[section][key])
      .sort()
      .map((key) => `${section}.${key}: ${before[section][key]} -> ${after[section][key]}`);
  });
}

function query(databaseUrl, sql) {
  const result = spawnSync('psql', [databaseUrl, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}

function rowQuery(databaseUrl, definition) {
  const restamped = RESTAMPED_COLUMNS[definition.table];
  if (!restamped) return renderExportQuery(definition);
  const columns = query(
    databaseUrl,
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${definition.table}' ORDER BY ordinal_position`,
  ).split('\n').filter(Boolean);
  return renderExportQuery(definition, { columns: columns.filter((column) => !restamped.includes(column)) });
}

export function fingerprintTenant(databaseUrl, tenantId) {
  if (!UUID_PATTERN.test(tenantId)) throw new Error('target tenant id must be a UUID');
  const literal = `'${tenantId}'`;
  const manifest = buildTenantRestoreManifest(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  const totals = Object.fromEntries(
    Object.entries(TOTAL_QUERIES).map(([name, sql]) => [
      name,
      query(databaseUrl, sql.replaceAll(':tenant', literal)).trim(),
    ]),
  );
  const tables = Object.fromEntries(
    manifest.definitions.map((definition) => {
      const copy = rowQuery(databaseUrl, definition).replaceAll(":'target_tenant_id'", literal);
      return [definition.table, hashRows(query(databaseUrl, copy))];
    }),
  );
  return { totals, tables };
}

function main([first, second, third]) {
  if (first === '--compare') {
    const [before, after] = [second, third].map((file) => JSON.parse(fs.readFileSync(file, 'utf8')));
    const differences = compareFingerprints(before, after);
    process.stdout.write(differences.length ? `${differences.join('\n')}\n` : 'identical\n');
    process.exitCode = differences.length ? 1 : 0;
    return;
  }
  if (!first || !second) {
    process.stderr.write('Usage: fingerprint.mjs <database_url> <tenant_id> | --compare <a.json> <b.json>\n');
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${JSON.stringify(fingerprintTenant(first, second), null, 2)}\n`);
}

if (process.argv[1] === import.meta.filename) main(process.argv.slice(2));
