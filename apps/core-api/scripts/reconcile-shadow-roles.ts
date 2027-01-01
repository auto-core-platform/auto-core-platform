/**
 * AUT-868 / ADR-0034: read-only reconciliation report of the legacy role against the shadow assignments and flags,
 * for every membership of every tenant. Exits 1 on any discrepancy or if the report is incomplete.
 *
 * The gate holds for every online system: run it there with zero discrepancies before the cutover revision is
 * deployed, from a checkout of that revision. Run it again after a later migration, backfill, catalogue or
 * authorization-code change, and attach the file to the cutover PR. Production only after explicit approval.
 *
 * Usage (from repository root; the report lands in apps/core-api):
 *   npm run db:reconcile:shadow-roles --workspace=core-api
 *   npm run db:reconcile:shadow-roles --workspace=core-api -- --out=<file>
 */
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { ApiRootModule } from '../src/api-root.module.js';
import { PERMISSION_CATALOGUE_VERSION } from '../src/permissions/permission-catalogue.js';
import { listRegisteredRoutes } from '../src/permissions/route-inventory.js';
import { SHADOW_BACKFILL_REVISION } from '../src/permissions/shadow-backfill.js';
import {
  operationChecks,
  reconcileShadowRoles,
  type Reconciliation,
} from '../src/permissions/shadow-reconciliation.js';
import { resolveDirectDatabaseUrl } from '../src/prisma/runtime-database-url.js';
import { isDirectRun } from './is-direct-run.mjs';

const DEFAULT_REPORT_FILE = 'shadow-role-reconciliation.json';
const MIGRATIONS_DIR = new URL('../prisma/migrations/', import.meta.url);

export type ReconciliationReport = Reconciliation & {
  generatedAt: string;
  revisions: {
    migration: string | null;
    backfill: number;
    catalogue: number;
    code: string;
  };
  /** Tenants whose backfill steps are recorded. Newer tenants get their shadow data from the writers. */
  backfillMarkers: { shadow: number; accounting: number };
  complete: boolean;
  incompleteReasons: string[];
};

export function parseReconcileArgv(argv: string[]): { out: string } {
  const flags = argv.slice(2);
  const out = flags[0]?.startsWith('--out=') ? flags[0].slice(6) : undefined;
  if (flags.length > 1 || (flags.length === 1 && !out)) {
    throw new Error('Usage: [--out=<file>]. The report covers all tenants.');
  }
  return { out: out ?? DEFAULT_REPORT_FILE };
}

/** A connection on which the database itself refuses every write. */
export async function openReadOnlyDatabase(connectionString: string) {
  const pool = new Pool({
    connectionString,
    options: '-c default_transaction_read_only=on',
  });
  const close = async () => {
    await db.$disconnect();
    await pool.end();
  };
  const db = new PrismaClient({ adapter: new PrismaPg(pool) });
  // `options` in the URL or a pooler can drop the setting, so ask the server.
  const { rows } = await pool.query<{ transaction_read_only: string }>(
    'SHOW transaction_read_only',
  );
  if (rows[0]?.transaction_read_only !== 'on') {
    await close();
    throw new Error('The database connection is not read-only.');
  }
  return { db, pool, close };
}

/** The applied migrations of the database, checked against the migrations of this checkout. */
async function migrationState(pool: Pool) {
  const { rows } = await pool.query<{ migration_name: string }>(
    'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
  );
  const applied = new Set(rows.map((row) => row.migration_name));
  const inCode = new Set(
    readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
  const differing = [
    ...[...inCode].filter((name) => !applied.has(name)),
    ...[...applied].filter((name) => !inCode.has(name)),
  ];
  return { latest: [...applied].sort().at(-1) ?? null, differing };
}

/** The checked-out commit; `-dirty` marks uncommitted changes to tracked files. */
function codeRevision(): string {
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: new URL('.', import.meta.url),
      encoding: 'utf8',
    }).trim();
  const dirty = git('status', '--porcelain', '--untracked-files=no');
  return `${git('rev-parse', 'HEAD')}${dirty ? '-dirty' : ''}`;
}

function incompleteReasons(
  result: Reconciliation,
  differingMigrations: string[],
): string[] {
  const { members, compared } = result.counts;
  return [
    ...(compared === members
      ? []
      : [`${members - compared} of ${members} memberships not compared`]),
    ...(differingMigrations.length === 0
      ? []
      : [
          `database and code differ in migrations: ${differingMigrations.join(', ')}`,
        ]),
  ];
}

export async function buildReconciliationReport(
  connectionString: string,
): Promise<ReconciliationReport> {
  const { db, pool, close } = await openReadOnlyDatabase(connectionString);
  try {
    const migrations = await migrationState(pool);
    const operations = operationChecks(listRegisteredRoutes(ApiRootModule));
    const snapshot = await db.$transaction(
      async (tx) => ({
        result: await reconcileShadowRoles(tx, { operations }),
        shadow: await tx.tenant.count({
          where: { roles_shadow_done_at: { not: null } },
        }),
        accounting: await tx.tenant.count({
          where: { roles_accounting_done_at: { not: null } },
        }),
      }),
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 60 * 60 * 1000,
      },
    );
    const reasons = incompleteReasons(snapshot.result, migrations.differing);
    return {
      generatedAt: new Date().toISOString(),
      revisions: {
        migration: migrations.latest,
        backfill: SHADOW_BACKFILL_REVISION,
        catalogue: PERMISSION_CATALOGUE_VERSION,
        code: codeRevision(),
      },
      backfillMarkers: {
        shadow: snapshot.shadow,
        accounting: snapshot.accounting,
      },
      complete: reasons.length === 0,
      incompleteReasons: reasons,
      ...snapshot.result,
    };
  } finally {
    await close();
  }
}

/** Writes the report file and returns the exit code. */
export async function runReconcileShadowRolesCli(
  argv: string[] = process.argv,
): Promise<number> {
  const { out } = parseReconcileArgv(argv);
  const connectionString = resolveDirectDatabaseUrl();
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }
  const report = await buildReconciliationReport(connectionString);
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify({
      report: out,
      revisions: report.revisions,
      counts: report.counts,
      discrepancies: report.discrepancies.length,
      incompleteReasons: report.incompleteReasons,
    }),
  );
  return report.complete && report.discrepancies.length === 0 ? 0 : 1;
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  runReconcileShadowRolesCli()
    .then((code) => {
      process.exit(code);
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}
