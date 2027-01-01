/**
 * AUT-867 / ADR-0034 rollout 2: seeds `TenantRole` system roles, assignments and owner/demo flags from the
 * legacy `TenantMember.role`. Idempotent: a tenant is recorded as completed and skipped on every later run,
 * and members already touched by an authorization writer are never overwritten. Authorization is unchanged.
 * AUT-4916: also gives existing ACCOUNTING members their assignment, once per tenant. Run it after the revision
 * with that role serves all requests: an older revision writes accounting members without an assignment.
 *
 * Production runs only after explicit approval; run on QA first.
 *
 * Usage (from repository root):
 *   npm run db:backfill:shadow-roles --workspace=core-api
 *   npm run db:backfill:shadow-roles --workspace=core-api -- --tenant=<tenant-id>
 */
import 'dotenv/config';
import { closeSystemPrismaConnections } from '../src/prisma/system-prisma-shutdown.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import { backfillShadowRoles } from '../src/permissions/shadow-backfill.js';
import { isDirectRun } from './is-direct-run.mjs';

export function parseShadowBackfillArgv(argv: string[]): { tenantId?: string } {
  const flags = argv.slice(2);
  const unknown = flags.find((flag) => !flag.startsWith('--tenant='));
  if (unknown) {
    throw new Error(
      `Unknown argument ${unknown}. Usage: --tenant=<tenant-id> (optional)`,
    );
  }
  if (flags.length === 0) return {};
  const tenantId = flags[0].slice('--tenant='.length).trim();
  // An empty value (an unset shell variable) must not widen the run to all tenants.
  if (flags.length > 1 || !tenantId) {
    throw new Error('Name exactly one tenant: --tenant=<tenant-id>');
  }
  return { tenantId };
}

async function main(): Promise<void> {
  const options = parseShadowBackfillArgv(process.argv);
  const db = new SystemPrismaService();
  await db.onModuleInit();
  try {
    const summary = await backfillShadowRoles(db, options);
    console.log(JSON.stringify(summary));
  } finally {
    await closeSystemPrismaConnections();
  }
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
