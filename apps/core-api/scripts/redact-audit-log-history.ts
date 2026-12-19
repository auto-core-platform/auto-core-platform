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
 * Before it touches anything it compares the newest external anchor with the stored chain (MISMATCH or an unreadable
 * store abort an execute; the status is part of the report). After the commit the new head hash is appended to the
 * anchor store (`AUDIT_ANCHOR_BUCKET`). If that append fails, run `--execute` again: it finds the maintenance row,
 * changes nothing and only anchors the head.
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

export type AnchorCheck = {
  status: 'NOT_CONFIGURED' | 'NONE' | 'OK' | 'MISMATCH' | 'UNAVAILABLE';
  chainIndex: number | null;
  hash: string | null;
};

export type RedactionReport = {
  mode: 'dry-run' | 'execute';
  tenantId: string;
  before: ChainState & { anchor: AnchorCheck };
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

type Scan = Pick<
  RedactionReport,
  'changedRows' | 'rechainedRows' | 'firstChangedChainIndex' | 'entities'
>;

/** Walks the chain; from the first row that changes on, every row is re-chained (written only in execute mode). */
async function scanAndRechain(
  client: PoolClient,
  options: RedactionOptions,
): Promise<Scan> {
  const scan: Scan = {
    changedRows: 0,
    rechainedRows: 0,
    firstChangedChainIndex: null,
    entities: [],
  };
  const entities = new Map<string, Scan['entities'][number]>();
  let prevHash: string | null = null;
  for await (const row of scanChain(client, options.tenantId)) {
    const plan =
      row.source === AUDIT_REDACTION_SOURCE ? null : planRowRedaction(row);
    if (plan) {
      scan.firstChangedChainIndex ??= row.chain_index;
      scan.changedRows += 1;
      entities.set(`${row.entity_type}\u0000${row.entity_id}`, {
        entityType: row.entity_type,
        entityId: row.entity_id,
      });
    }
    if (scan.firstChangedChainIndex === null) {
      prevHash = row.hash;
      continue;
    }
    scan.rechainedRows += 1;
    if (options.execute) prevHash = await updateRow(client, row, plan, prevHash);
  }
  scan.entities = [...entities.values()];
  return scan;
}

async function finishExecute(
  client: PoolClient,
  options: RedactionOptions,
  report: RedactionReport,
): Promise<void> {
  report.maintenanceRowId = await appendMaintenanceRow(client, options, {
    changedRows: report.changedRows,
    rechainedRows: report.rechainedRows,
    entityCount: report.entities.length,
    firstChangedChainIndex: report.firstChangedChainIndex,
    oldHeadIndex: report.before.headIndex,
    oldHeadHash: report.before.headHash,
  });
  const after = await recheckIntegrity(client, options.tenantId);
  if (after.status !== 'OK') {
    throw new Error(
      `Integrity check after re-chain failed at ${after.firstBrokenIndex} (${after.brokenReason}); rolled back.`,
    );
  }
  report.after = after;
}

/** Compares the newest external anchor with the stored row hash at its position (same rule as the integrity view). */
async function checkAnchor(
  client: PoolClient,
  store: AuditAnchorStore | null,
  tenantId: string,
): Promise<AnchorCheck> {
  if (!store) return { status: 'NOT_CONFIGURED', chainIndex: null, hash: null };
  try {
    const anchor = await store.latest(tenantId);
    if (!anchor) return { status: 'NONE', chainIndex: null, hash: null };
    const { rows } = await client.query<{ hash: string | null }>(
      'SELECT hash FROM audit_logs WHERE tenant_id = $1 AND chain_index = $2',
      [tenantId, anchor.chainIndex],
    );
    return {
      status: rows[0]?.hash === anchor.hash ? 'OK' : 'MISMATCH',
      chainIndex: anchor.chainIndex,
      hash: anchor.hash,
    };
  } catch {
    return { status: 'UNAVAILABLE', chainIndex: null, hash: null };
  }
}

/**
 * A mismatching anchor is legitimate only as the left-over of an earlier run whose anchoring failed: a maintenance row
 * exists after the chain position the anchor covers, and the anchor is not newer than the head that run recorded.
 */
async function isInterruptedRunAnchor(
  client: PoolClient,
  tenantId: string,
  anchor: AnchorCheck,
): Promise<boolean> {
  const { rows } = await client.query<{
    after: { oldHeadIndex?: number; oldHeadHash?: string | null } | null;
  }>(
    `SELECT "after" FROM audit_logs WHERE tenant_id = $1 AND source = $2
      ORDER BY chain_index DESC LIMIT 1`,
    [tenantId, AUDIT_REDACTION_SOURCE],
  );
  const run = rows[0]?.after;
  if (!run || anchor.chainIndex === null) return false;
  if (typeof run.oldHeadIndex !== 'number') return false;
  if (anchor.chainIndex > run.oldHeadIndex) return false;
  return (
    anchor.chainIndex < run.oldHeadIndex || anchor.hash === run.oldHeadHash
  );
}

type AnchorGate = 'proceed' | 'anchor-only';

function gateAnchor(
  options: RedactionOptions,
  anchor: AnchorCheck,
  interrupted: boolean,
): AnchorGate {
  if (!options.execute) return 'proceed';
  if (anchor.status === 'UNAVAILABLE') {
    throw new Error(
      'The external anchor store could not be read; not touching the chain.',
    );
  }
  if (anchor.status !== 'MISMATCH') return 'proceed';
  if (!interrupted) {
    throw new Error(
      `The newest external anchor (index ${anchor.chainIndex}) does not match the stored chain; the chain may have been recomputed. Not touching it.`,
    );
  }
  return 'anchor-only';
}

async function redactInTransaction(
  client: PoolClient,
  options: RedactionOptions,
  anchorStore: AuditAnchorStore | null,
): Promise<RedactionReport> {
  await client.query("SELECT set_config('acp.allow_purge', 'on', true)");
  await client.query('SELECT audit_logs_chain_pending($1)', [options.tenantId]);
  const state = await chainState(client, options.tenantId);
  if (state.status !== 'OK') {
    throw new Error(
      `Chain of tenant ${options.tenantId} is broken at ${state.firstBrokenIndex} (${state.brokenReason}); not touching it.`,
    );
  }
  const anchor = await checkAnchor(client, anchorStore, options.tenantId);
  const interrupted =
    anchor.status === 'MISMATCH' &&
    (await isInterruptedRunAnchor(client, options.tenantId, anchor));
  const gate = gateAnchor(options, anchor, interrupted);
  const before = { ...state, anchor };
  const scan: Scan =
    gate === 'anchor-only'
      ? { changedRows: 0, rechainedRows: 0, firstChangedChainIndex: null, entities: [] }
      : await scanAndRechain(client, options);
  const report: RedactionReport = {
    mode: options.execute ? 'execute' : 'dry-run',
    tenantId: options.tenantId,
    before,
    ...scan,
    // Anchor-only retry: the chain is already re-chained, only the new head is still to be anchored.
    after: gate === 'anchor-only' ? state : null,
    maintenanceRowId: null,
    anchor: null,
  };
  if (options.execute && report.changedRows > 0) {
    await finishExecute(client, options, report);
  }
  return report;
}

/** Commits only a successful execute; the dry run and every failure roll back. */
async function runTransaction(
  pool: Pool,
  options: RedactionOptions,
  anchorStore: AuditAnchorStore | null,
): Promise<RedactionReport> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const report = await redactInTransaction(client, options, anchorStore);
    await client.query(report.after ? 'COMMIT' : 'ROLLBACK');
    return report;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Appends the new head to the external anchor store; an anchor already there counts as done only if it matches. */
async function anchorHead(
  store: AuditAnchorStore,
  tenantId: string,
  head: { index: number; hash: string },
): Promise<void> {
  try {
    await store.append({
      tenantId,
      chainIndex: head.index,
      hash: head.hash,
      anchoredAt: new Date().toISOString(),
    });
  } catch (error) {
    if (!(error instanceof AuditAnchorExistsError)) throw error;
    const stored = await store.latest(tenantId);
    if (stored?.chainIndex !== head.index || stored.hash !== head.hash) {
      throw new Error(
        `An anchor at index ${head.index} already exists with a different hash.`,
        { cause: error },
      );
    }
  }
}

/**
 * Runs the redaction for one tenant: one transaction, then (execute only) the external anchor of the new head.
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
  const report = await runTransaction(pool, options, anchorStore);
  const head = report.after;
  if (head?.headHash && anchorStore) {
    await anchorHead(anchorStore, options.tenantId, {
      index: head.headIndex,
      hash: head.headHash,
    });
    report.anchor = { chainIndex: head.headIndex, hash: head.headHash };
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
      createAuditAnchorStore(),
    );
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  try {
    const report = await runRedactAuditHistoryCli();
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  void main();
}
