/**
 * AUT-2540: sets invoice_items.position of issued/paid invoices from the frozen snapshot order.
 * Only the position column changes; amounts, numbers and snapshots are untouched.
 *
 * Default is dry-run (counts per status). Pass --execute to write. Run on QA first;
 * production only after explicit approval.
 *
 * Usage (from repository root):
 *   npm run db:backfill:invoice-item-positions --workspace=core-api
 *   npm run db:backfill:invoice-item-positions --workspace=core-api -- --execute [--tenant=<id>]
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { isDirectRun } from './is-direct-run.mjs';
import {
  backfillInvoiceItemPositions,
  type InvoiceItemPositionBackfillOptions,
} from '../src/invoices/invoice-item-position-backfill.js';

const USAGE =
  'Usage: npm run db:backfill:invoice-item-positions --workspace=core-api -- [--dry-run|--execute] [--tenant=<id>]';

export function parseInvoicePositionBackfillArgv(
  argv: string[],
): InvoiceItemPositionBackfillOptions {
  const flags = argv.slice(2);
  const unknown = flags.find(
    (flag) =>
      flag !== '--execute' &&
      flag !== '--dry-run' &&
      !flag.startsWith('--tenant='),
  );
  if (unknown) {
    throw new Error(`Unknown argument ${unknown}. ${USAGE}`);
  }
  if (flags.includes('--execute') && flags.includes('--dry-run')) {
    throw new Error('Pass either --dry-run or --execute, not both.');
  }
  const tenantFlag = flags.find((flag) => flag.startsWith('--tenant='));
  const tenantId = tenantFlag?.slice('--tenant='.length).trim();
  if (tenantFlag && !tenantId) {
    throw new Error('--tenant requires a tenant id.');
  }
  return { execute: flags.includes('--execute'), tenantId };
}

async function run() {
  const options = parseInvoicePositionBackfillArgv(process.argv);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }
  const pool = new Pool({ connectionString });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    return await backfillInvoiceItemPositions(prisma, options);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  run()
    .then((summary) => {
      const mode = process.argv.includes('--execute') ? 'execute' : 'dry-run';
      console.log(`${mode}: ${JSON.stringify(summary, null, 2)}`);
      process.exit(0);
    })
    .catch((error: unknown) => {
      console.error(
        error instanceof Error ? error.message : `Unexpected error: ${String(error)}`,
      );
      process.exit(1);
    });
}
