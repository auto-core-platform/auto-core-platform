/**
 * AUT-4681: read-only list of cars whose booked preparation cost counted an undone part issue as a
 * second issue. Nothing is written; a person corrects each car. The booked row stays, so a car that
 * was already corrected by hand is listed again.
 *
 * `overstatedBy` is what the parts were booked too high. `laborCost` is computed from the lines as
 * they are now: `bookedAmount` should equal `partsCost + overstatedBy + laborCost`; check by hand
 * when it does not.
 *
 * Usage (from repository root):
 *   npm run vehicle-stock:report-wrong-prep-cost --workspace=core-api
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { isDirectRun } from './is-direct-run.mjs';
import { reportWrongPrepCosts } from './stock-prep-wrong-cost.js';

async function printWrongPrepCosts(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    console.log(JSON.stringify(await reportWrongPrepCosts(prisma), null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  printWrongPrepCosts().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
