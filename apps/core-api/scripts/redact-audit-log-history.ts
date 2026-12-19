/**
 * AUT-2666: one-off maintenance script, per tenant. Redacts personal data in EXISTING audit rows and re-chains
 * the hash chain. Never an API endpoint, never a scheduled job, never deletes a row.
 *
 * What it does (one transaction, under the tenant's audit advisory lock):
 *  1. chains pending rows and verifies the chain (aborts on a broken chain, the report shows head before),
 *  2. applies the current audit field policy (`audit-field-policy.ts`) to `before`/`after`/`diff` and sets
 *     `entity_label` to null for policy-suppressed entity types,
 *  3. recomputes `prev_hash`/`hash` from the first changed row to the head,
 *  4. appends ONE maintenance row (ids and counts only),
 *  5. re-runs the integrity check from scratch and aborts unless it is OK.
 * After the commit the new head hash is appended to the external anchor store (`AUDIT_ANCHOR_BUCKET`).
 *
 * Default is a dry run: it reports the rows and entity ids it would change and rolls everything back.
 *
 * Usage (from the repository root; QA first, production only with explicit approval):
 *   npm run audit:redact-history -w core-api -- --tenant <tenantId>
 *   AUDIT_REDACTION_CONFIRM=<tenantId> npm run audit:redact-history -w core-api -- \
 *     --tenant <tenantId> --execute --operator <actor id>
 */
import 'dotenv/config';
import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { Pool, type PoolClient } from 'pg';
import {
  AuditAnchorExistsError,
  createAuditAnchorStore,
  type AuditAnchorStore,
} from '../src/audit/audit-anchor.store.js';
import {
  applyAuditFieldPolicy,
  applyAuditFieldPolicyToDiff,
  isAuditLabelSuppressed,
} from '../src/audit/audit-field-policy.js';

/** `source` of the maintenance row; rows with this source are never redacted again. */
export const AUDIT_REDACTION_SOURCE = 'AUDIT_HISTORY_REDACTION';
const BATCH_SIZE = 1_000;
const ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

export type RedactionOptions = {
  tenantId: string;
  execute: boolean;
  /** Id of the executing party (no name or e-mail); stored on the maintenance row. */
  operator: string | null;
};

export function parseRedactionArgv(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): RedactionOptions {
  const args = argv.slice(2);
  const read = (flag: string): string | null => {
    const at = args.indexOf(flag);
    return at >= 0 ? (args[at + 1] ?? null) : null;
  };
  const known = new Set(['--tenant', '--operator', '--execute', '--dry-run']);
  const unknown = args.find(
    (arg, i) =>
      !known.has(arg) && !['--tenant', '--operator'].includes(args[i - 1]),
  );
  if (unknown) throw new Error(`Unknown argument ${unknown}.`);
  const execute = args.includes('--execute');
  if (execute && args.includes('--dry-run')) {
    throw new Error('Pass either --dry-run or --execute, not both.');
  }
  const tenantId = read('--tenant');
  if (!tenantId || !ID_PATTERN.test(tenantId)) {
    throw new Error('--tenant <tenantId> is required.');
  }
  const operator = read('--operator');
  if (operator !== null && !ID_PATTERN.test(operator)) {
    throw new Error('--operator must be an id (letters, digits, . _ : -).');
  }
  if (execute) {
    if (!operator) throw new Error('--execute needs --operator <actor id>.');
    if (env.AUDIT_REDACTION_CONFIRM !== tenantId) {
      throw new Error(
        'Set AUDIT_REDACTION_CONFIRM to the tenant id to run with --execute (production needs explicit approval).',
      );
    }
  }
  return { tenantId, execute, operator };
}

type AuditRowFields = {
  entity_type: string;
  entity_label: string | null;
  before: unknown;
  after: unknown;
  diff: unknown;
};

export type RowRedaction = Partial<
  Pick<AuditRowFields, 'entity_label' | 'before' | 'after' | 'diff'>
>;

/** The columns of a row that the current policy changes; null when the row is already clean. */
export function planRowRedaction(row: AuditRowFields): RowRedaction | null {
  const next: RowRedaction = {};
  if (row.entity_label !== null && isAuditLabelSuppressed(row.entity_type)) {
    next.entity_label = null;
  }
  const before = applyAuditFieldPolicy(row.entity_type, row.before);
  const after = applyAuditFieldPolicy(row.entity_type, row.after);
  const diff = applyAuditFieldPolicyToDiff(row.entity_type, row.diff);
  if (!isDeepStrictEqual(before, row.before)) next.before = before;
  if (!isDeepStrictEqual(after, row.after)) next.after = after;
  if (!isDeepStrictEqual(diff, row.diff)) next.diff = diff;
  return Object.keys(next).length > 0 ? next : null;
}

export type ChainState = {
  status: 'OK' | 'BROKEN';
  entries: number;
  headIndex: number;
  headHash: string | null;
  firstBrokenIndex: number | null;
  brokenReason: string | null;
};

export type RedactionReport = {
  mode: 'dry-run' | 'execute';
  tenantId: string;
  before: ChainState;
  changedRows: number;
  rechainedRows: number;
  firstChangedChainIndex: number | null;
  /** Distinct audited entities whose rows change (ids only). */
  entities: { entityType: string; entityId: string }[];
  /** Execute only. */
  after: ChainState | null;
  maintenanceRowId: string | null;
  anchor: { chainIndex: number; hash: string } | null;
};

async function chainState(
  client: PoolClient,
  tenantId: string,
): Promise<ChainState> {
  const { rows } = await client.query<{
    verified_index: number;
    verified_hash: string | null;
    broken_chain_index: number | null;
    broken_reason: string | null;
  }>('SELECT * FROM audit_logs_verify_chain($1, 0, NULL)', [tenantId]);
  const r = rows[0];
  return {
    status: r.broken_chain_index === null ? 'OK' : 'BROKEN',
    entries: r.verified_index,
    headIndex: r.verified_index,
    headHash: r.verified_hash,
    firstBrokenIndex: r.broken_chain_index,
    brokenReason: r.broken_reason,
  };
}

type ScannedRow = AuditRowFields & {
  id: string;
  chain_index: number;
  source: string | null;
  entity_id: string;
  hash: string;
};

async function* scanChain(
  client: PoolClient,
  tenantId: string,
): AsyncGenerator<ScannedRow> {
  let after = 0;
  for (;;) {
    const { rows } = await client.query<ScannedRow>(
      `SELECT id, chain_index, source, entity_type, entity_id, entity_label, "before", "after", diff, hash
         FROM audit_logs WHERE tenant_id = $1 AND chain_index > $2
        ORDER BY chain_index LIMIT ${BATCH_SIZE}`,
      [tenantId, after],
    );
    for (const row of rows) yield row;
    if (rows.length < BATCH_SIZE) return;
    after = rows[rows.length - 1].chain_index;
  }
}

const JSON_COLUMNS = new Set(['before', 'after', 'diff']);

async function updateRow(
  client: PoolClient,
  row: ScannedRow,
  plan: RowRedaction | null,
  prevHash: string | null,
): Promise<string> {
  const sets = ['prev_hash = $2'];
  const params: unknown[] = [row.id, prevHash];
  for (const [column, value] of Object.entries(plan ?? {})) {
    params.push(
      JSON_COLUMNS.has(column) && value !== null ? JSON.stringify(value) : value,
    );
    sets.push(
      `"${column}" = $${params.length}${JSON_COLUMNS.has(column) ? '::jsonb' : ''}`,
    );
  }
  await client.query(
    `UPDATE audit_logs SET ${sets.join(', ')} WHERE id = $1`,
    params,
  );
  // The hash is computed from the stored row, so it needs its own statement after the content and prev_hash changed.
  const { rows } = await client.query<{ hash: string }>(
    `UPDATE audit_logs a SET hash = audit_logs_compute_hash(a) WHERE a.id = $1 RETURNING a.hash`,
    [row.id],
  );
  return rows[0].hash;
}

async function appendMaintenanceRow(
  client: PoolClient,
  options: RedactionOptions,
  summary: Record<string, number | string | null>,
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO audit_logs (id, tenant_id, entity_type, entity_id, action, actor_user_id, actor_type, source,
                             "after", changed_fields, redacted_fields)
     VALUES (gen_random_uuid()::text, $1, 'AuditLog', $1, 'UPDATE', $2, 'SYSTEM', $3, $4::jsonb, '[]'::jsonb, '[]'::jsonb)
     RETURNING id`,
    [
      options.tenantId,
      options.operator,
      AUDIT_REDACTION_SOURCE,
      JSON.stringify(summary),
    ],
  );
  return rows[0].id;
}

/** Re-runs the integrity check from scratch: the stored check row is replaced, so the trigger walks the whole chain. */
async function recheckIntegrity(
  client: PoolClient,
  tenantId: string,
): Promise<ChainState> {
  await client.query('DELETE FROM audit_integrity_checks WHERE tenant_id = $1', [
    tenantId,
  ]);
  const { rows } = await client.query<{
    status: string;
    verified_index: number;
    verified_hash: string | null;
    first_broken_index: number | null;
    broken_reason: string | null;
  }>(
    'INSERT INTO audit_integrity_checks (tenant_id) VALUES ($1) RETURNING status, verified_index, verified_hash, first_broken_index, broken_reason',
    [tenantId],
  );
  const r = rows[0];
  return {
    status: r.status === 'OK' ? 'OK' : 'BROKEN',
    entries: r.verified_index,
    headIndex: r.verified_index,
    headHash: r.verified_hash,
    firstBrokenIndex: r.first_broken_index,
    brokenReason: r.broken_reason,
  };
}

async function redactInTransaction(
  client: PoolClient,
  options: RedactionOptions,
): Promise<RedactionReport> {
  await client.query("SELECT set_config('acp.allow_purge', 'on', true)");
  await client.query('SELECT audit_logs_chain_pending($1)', [options.tenantId]);
  const before = await chainState(client, options.tenantId);
  if (before.status !== 'OK') {
    throw new Error(
      `Chain of tenant ${options.tenantId} is broken at ${before.firstBrokenIndex} (${before.brokenReason}); not touching it.`,
    );
  }

  let changedRows = 0;
  let rechainedRows = 0;
  let firstChangedChainIndex: number | null = null;
  let prevHash: string | null = null;
  const entities = new Map<string, { entityType: string; entityId: string }>();

  for await (const row of scanChain(client, options.tenantId)) {
    const plan =
      row.source === AUDIT_REDACTION_SOURCE ? null : planRowRedaction(row);
    if (plan && firstChangedChainIndex === null) {
      firstChangedChainIndex = row.chain_index;
    }
    if (plan) {
      changedRows += 1;
      entities.set(`${row.entity_type}\u0000${row.entity_id}`, {
        entityType: row.entity_type,
        entityId: row.entity_id,
      });
    }
    if (firstChangedChainIndex === null) {
      prevHash = row.hash;
      continue;
    }
    rechainedRows += 1;
    if (options.execute) {
      prevHash = await updateRow(client, row, plan, prevHash);
    }
  }

  const report: RedactionReport = {
    mode: options.execute ? 'execute' : 'dry-run',
    tenantId: options.tenantId,
    before,
    changedRows,
    rechainedRows,
    firstChangedChainIndex,
    entities: [...entities.values()],
    after: null,
    maintenanceRowId: null,
    anchor: null,
  };
  if (!options.execute || changedRows === 0) return report;

  report.maintenanceRowId = await appendMaintenanceRow(client, options, {
    changedRows,
    rechainedRows,
    entityCount: entities.size,
    firstChangedChainIndex,
    oldHeadIndex: before.headIndex,
    oldHeadHash: before.headHash,
  });
  const after = await recheckIntegrity(client, options.tenantId);
  if (after.status !== 'OK') {
    throw new Error(
      `Integrity check after re-chain failed at ${after.firstBrokenIndex} (${after.brokenReason}); rolled back.`,
    );
  }
  report.after = after;
  return report;
}

/**
 * Runs the redaction for one tenant. The dry run (and every failure) rolls the transaction back; only a successful
 * execute commits, then anchors the new head in the external store.
 */
export async function redactAuditHistory(
  pool: Pool,
  options: RedactionOptions,
  anchorStore: AuditAnchorStore | null,
): Promise<RedactionReport> {
  if (options.execute && !anchorStore) {
    throw new Error(
      'AUDIT_ANCHOR_BUCKET is not configured: the new head hash must be anchored externally before running with --execute.',
    );
  }
  const client = await pool.connect();
  let report: RedactionReport;
  try {
    await client.query('BEGIN');
    try {
      report = await redactInTransaction(client, options);
      await client.query(report.after ? 'COMMIT' : 'ROLLBACK');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    client.release();
  }
  if (report.after?.headHash && anchorStore) {
    const anchor = {
      tenantId: options.tenantId,
      chainIndex: report.after.headIndex,
      hash: report.after.headHash,
      anchoredAt: new Date().toISOString(),
    };
    try {
      await anchorStore.append(anchor);
    } catch (error) {
      if (!(error instanceof AuditAnchorExistsError)) throw error;
    }
    report.anchor = { chainIndex: anchor.chainIndex, hash: anchor.hash };
  }
  return report;
}

export async function runRedactAuditHistoryCli(
  argv: string[] = process.argv,
): Promise<RedactionReport> {
  const options = parseRedactionArgv(argv);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }
  const pool = new Pool({ connectionString });
  try {
    return await redactAuditHistory(
      pool,
      options,
      options.execute ? createAuditAnchorStore() : null,
    );
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  runRedactAuditHistoryCli()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      process.exit(0);
    })
    .catch((error: unknown) => {
      console.error(
        error instanceof Error ? error.message : `Unexpected error: ${String(error)}`,
      );
      process.exit(1);
    });
}
