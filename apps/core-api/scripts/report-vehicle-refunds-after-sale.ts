/**
 * AUT-4660: read-only list of transport damage refunds that were booked on the vehicle stock account
 * although the car had left the stock (sale or cancelled purchase). Nothing is written or corrected.
 *
 * Usage (from repository root):
 *   npm run vehicle:report-refunds-after-sale --workspace=core-api
 */
import 'dotenv/config';
import { PrismaClient, type Prisma } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { isDirectRun } from './is-direct-run.mjs';

const BATCH_SIZE = 500;

type ClaimRow = {
  id: string;
  tenant_id: string;
  refund_ledger_entry_id: string | null;
};

type EntryRow = {
  id: string;
  vehicle_id: string;
  amount: Prisma.Decimal;
  createdAt: Date;
};

type MovementRow = {
  entry_type: 'SALE' | 'PURCHASE';
  amount: Prisma.Decimal;
  reversal_of_id: string | null;
};

export type RefundReportStore = {
  vehicleTransportClaim: {
    findMany: (args: object) => Promise<ClaimRow[]>;
  };
  vehicleLedgerEntry: {
    findFirst: (args: object) => Promise<EntryRow | null>;
    findMany: (args: object) => Promise<MovementRow[]>;
  };
};

export type WrongRefundEntry = {
  tenantId: string;
  claimId: string;
  vehicleId: string;
  ledgerEntryId: string;
  amount: string;
  bookedAt: string;
};

/** True: the row put the car into stock. False: it took it out. Null: a value correction. */
function intoStock(row: MovementRow): boolean | null {
  if (row.entry_type === 'SALE') return row.amount.gt(0);
  if (row.amount.gt(0)) return true;
  return row.reversal_of_id ? false : null;
}

async function findWrongEntry(
  store: RefundReportStore,
  claim: ClaimRow,
): Promise<WrongRefundEntry | null> {
  const entry = await store.vehicleLedgerEntry.findFirst({
    where: { tenant_id: claim.tenant_id, id: claim.refund_ledger_entry_id },
    select: { id: true, vehicle_id: true, amount: true, createdAt: true },
  });
  if (!entry) return null;
  const movements = await store.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: claim.tenant_id,
      vehicle_id: entry.vehicle_id,
      entry_type: { in: ['SALE', 'PURCHASE'] },
      createdAt: { lt: entry.createdAt },
    },
    orderBy: { createdAt: 'desc' },
    select: { entry_type: true, amount: true, reversal_of_id: true },
  });
  const last = movements.map(intoStock).find((state) => state !== null);
  if (last !== false) return null;
  return {
    tenantId: claim.tenant_id,
    claimId: claim.id,
    vehicleId: entry.vehicle_id,
    ledgerEntryId: entry.id,
    amount: entry.amount.toFixed(2),
    bookedAt: entry.createdAt.toISOString(),
  };
}

export async function reportVehicleRefundsAfterSale(
  store: RefundReportStore,
): Promise<WrongRefundEntry[]> {
  const found: WrongRefundEntry[] = [];
  let cursor: string | undefined;
  let claims: ClaimRow[];

  do {
    claims = await store.vehicleTransportClaim.findMany({
      where: {
        refund_ledger_entry_id: { not: null },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: BATCH_SIZE,
      select: { id: true, tenant_id: true, refund_ledger_entry_id: true },
    });
    for (const claim of claims) {
      const wrong = await findWrongEntry(store, claim);
      if (wrong) found.push(wrong);
    }
    cursor = claims.at(-1)?.id;
  } while (claims.length === BATCH_SIZE);

  return found;
}

async function runCli(): Promise<WrongRefundEntry[]> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  return reportVehicleRefundsAfterSale(
    prisma as unknown as RefundReportStore,
  ).finally(() => prisma.$disconnect());
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  runCli()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
