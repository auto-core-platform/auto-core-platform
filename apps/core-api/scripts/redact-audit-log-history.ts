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
 * anchor store (`AUDIT_ANCHOR_BUCKET`). If that append fails, the full report is printed and the script exits non-zero;
 * retry with `--anchor-only --expect-head <index>:<hash>` using the head from that report.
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
  /** `--anchor-only --expect-head <index>:<hash>`: only anchors the head a failed run reported; changes no row. */
  anchorOnly: { index: number; hash: string } | null;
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
  const valued = ['--tenant', '--operator', '--expect-head'];
  const known = new Set([...valued, '--execute', '--dry-run', '--anchor-only']);
  const unknown = args.find(
    (arg, i) =>
      !known.has(arg) && !valued.includes(args[i - 1]),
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
  const anchorOnly = parseAnchorOnly(
    args.includes('--anchor-only'),
    read('--expect-head'),
  );
  assertGuards({
    tenantId,
    execute,
    operator,
    anchorOnly,
    dryRunFlag: args.includes('--dry-run'),
    confirm: env.AUDIT_REDACTION_CONFIRM,
  });
  return { tenantId, execute, operator, anchorOnly };
}

/** Every mode that writes needs the tenant confirmation; `--execute` also needs the operator id. */
function assertGuards(input: {
  tenantId: string;
  execute: boolean;
  operator: string | null;
  anchorOnly: RedactionOptions['anchorOnly'];
  dryRunFlag: boolean;
  confirm: string | undefined;
}): void {
  const writes = input.execute || input.anchorOnly !== null;
  if (input.anchorOnly && (input.execute || input.dryRunFlag)) {
    throw new Error('--anchor-only cannot be combined with --execute or --dry-run.');
  }
  if (input.execute && !input.operator) {
    throw new Error('--execute needs --operator <actor id>.');
  }
  if (writes && input.confirm !== input.tenantId) {
    throw new Error(
      'Set AUDIT_REDACTION_CONFIRM to the tenant id to run with --execute or --anchor-only (production needs explicit approval).',
    );
  }
}

function parseAnchorOnly(
  flag: boolean,
  expectHead: string | null,
): RedactionOptions['anchorOnly'] {
  if (!flag) {
    if (expectHead) throw new Error('--expect-head needs --anchor-only.');
    return null;
  }
  const match = /^(\d{1,9}):([0-9a-f]{64})$/.exec(expectHead ?? '');
  if (!match) {
    throw new Error('--anchor-only needs --expect-head <index>:<hash> from the failed run report.');
  }
  return { index: Number(match[1]), hash: match[2] };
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

/** Compares the newest external anchor with the stored row hash (same rule as the integrity view). Only store errors count as UNAVAILABLE. */
async function checkAnchor(
  client: PoolClient,
  store: AuditAnchorStore | null,
  tenantId: string,
): Promise<AnchorCheck> {
  if (!store) return { status: 'NOT_CONFIGURED', chainIndex: null, hash: null };
  let anchor: Awaited<ReturnType<AuditAnchorStore['latest']>>;
  try {
    anchor = await store.latest(tenantId);
  } catch {
    return { status: 'UNAVAILABLE', chainIndex: null, hash: null };
  }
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
}

/** A real run never starts on an unreadable store or a chain that no longer matches its newest anchor. */
function assertAnchorAllowsRun(options: RedactionOptions, anchor: AnchorCheck): void {
  if (!options.execute) return;
  if (anchor.status === 'UNAVAILABLE') {
    throw new Error('The external anchor store could not be read; not touching the chain.');
  }
  if (anchor.status === 'MISMATCH') {
    throw new Error(
      `The newest external anchor (index ${anchor.chainIndex}) does not match the stored chain; the chain may have been recomputed. Not touching it.`,
    );
  }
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
  assertAnchorAllowsRun(options, anchor);
  const before = { ...state, anchor };
  const scan = await scanAndRechain(client, options);
  const report: RedactionReport = {
    mode: options.execute ? 'execute' : 'dry-run',
    tenantId: options.tenantId,
    before,
    ...scan,
    after: null,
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

/** The commit succeeded but the anchor append failed: the report of the real run travels with the error. */
export class AnchorFailedError extends Error {
  constructor(
    readonly report: RedactionReport,
    cause: unknown,
  ) {
    super(
      `Chain re-chained and committed, but anchoring failed (${cause instanceof Error ? cause.message : String(cause)}). Anchor head ${report.after?.headIndex}:${report.after?.headHash} with --anchor-only --expect-head.`,
      { cause },
    );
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
    try {
      await anchorHead(anchorStore, options.tenantId, {
        index: head.headIndex,
        hash: head.headHash,
      });
    } catch (error) {
      throw new AnchorFailedError(report, error);
    }
    report.anchor = { chainIndex: head.headIndex, hash: head.headHash };
  }
  return report;
}

async function verifyReportedHead(
  client: PoolClient,
  tenantId: string,
  expected: { index: number; hash: string },
  anchorStore: AuditAnchorStore,
): Promise<void> {
  const chain = await chainState(client, tenantId);
  if (chain.status !== 'OK') {
    throw new Error(`Chain of tenant ${tenantId} is broken; not anchoring.`);
  }
  const { rows } = await client.query<{
    hash: string;
    source: string | null;
    after: { oldHeadIndex?: number } | null;
  }>(
    'SELECT hash, source, "after" FROM audit_logs WHERE tenant_id = $1 AND chain_index = $2',
    [tenantId, expected.index],
  );
  const row = rows[0];
  if (row?.hash !== expected.hash || row.source !== AUDIT_REDACTION_SOURCE) {
    throw new Error('The expected head does not match the maintenance row of the chain.');
  }
  const newest = await anchorStore.latest(tenantId);
  if (newest && newest.chainIndex > (row.after?.oldHeadIndex ?? -1)) {
    throw new Error('The newest anchor is already newer than the replaced head; nothing to anchor.');
  }
}

/**
 * Explicit retry after a failed anchor append. The operator passes the head from the failed run's report (a value a
 * database-only attacker cannot change). Checks: the chain verifies, the row at that index carries that hash and is
 * the maintenance row, and the newest anchor is not newer than the head that run replaced. Writes no audit row.
 */
export async function anchorReportedHead(
  pool: Pool,
  options: RedactionOptions,
  anchorStore: AuditAnchorStore | null,
): Promise<{ chainIndex: number; hash: string }> {
  const expected = options.anchorOnly;
  if (!expected || !anchorStore) {
    throw new Error('--anchor-only needs --expect-head and a configured anchor store.');
  }
  const client = await pool.connect();
  try {
    await verifyReportedHead(client, options.tenantId, expected, anchorStore);
  } finally {
    client.release();
  }
  await anchorHead(anchorStore, options.tenantId, expected);
  return { chainIndex: expected.index, hash: expected.hash };
}

export async function runRedactAuditHistoryCli(
  argv: string[] = process.argv,
): Promise<RedactionReport | { anchored: { chainIndex: number; hash: string } }> {
  const options = parseRedactionArgv(argv);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }
  const pool = new Pool({ connectionString });
  try {
    const store = createAuditAnchorStore();
    if (options.anchorOnly) {
      return { anchored: await anchorReportedHead(pool, options, store) };
    }
    return await redactAuditHistory(pool, options, store);
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  try {
    const result = await runRedactAuditHistoryCli();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    if (error instanceof AnchorFailedError) {
      process.stdout.write(`${JSON.stringify(error.report, null, 2)}\n`);
    }
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  void main();
}
