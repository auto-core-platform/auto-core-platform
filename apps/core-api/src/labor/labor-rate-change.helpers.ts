import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  chunked,
  RATE_TRANSACTION_OPTIONS,
  writeRates,
} from './labor-rate-write.js';

const dbDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

interface DueChange {
  id: string;
  labor_operation_id: string | null;
  labor_category_id: string | null;
  hourly_rate: Prisma.Decimal;
  valid_from: Date;
  created_by_user_id: string | null;
}

/**
 * AUT-3443: writes planned rates that have reached their day into the operation or category and
 * removes them. Each batch is one day of one planner, oldest first.
 */
export async function applyDueLaborRates(
  prisma: PrismaService,
  tenantId: string,
  today: string,
): Promise<void> {
  const due = await prisma.laborRateChange.findMany({
    where: { tenant_id: tenantId, valid_from: { lte: dbDate(today) } },
    orderBy: { valid_from: 'asc' },
  });
  for (const batch of batchesOf(due)) {
    await applyBatch(prisma, tenantId, batch);
  }
}

function batchesOf(due: DueChange[]): DueChange[][] {
  const batches = new Map<string, DueChange[]>();
  for (const change of due) {
    const key = `${change.valid_from.getTime()}|${change.created_by_user_id}`;
    const batch = batches.get(key) ?? [];
    batch.push(change);
    batches.set(key, batch);
  }
  return [...batches.values()];
}

/**
 * Runs as a job in the name of the planner, so the audit log does not blame whoever happened to
 * send the first request of the day.
 */
function asPlanner<T>(
  tenantId: string,
  userId: string | null,
  work: () => Promise<T>,
): Promise<T> {
  return TenantContextStorage.run(async () => {
    TenantContextStorage.setUser({
      userId: userId ?? 'labor-rate-plan',
      email: '',
      tenantId,
      role: 'worker',
      servicePrincipal: { kind: 'worker' },
    });
    TenantContextStorage.setRequestMeta({
      requestId: randomUUID(),
      traceId: randomUUID(),
      source: 'JOB',
    });
    return await work();
  });
}

async function applyBatch(
  prisma: PrismaService,
  tenantId: string,
  batch: DueChange[],
): Promise<void> {
  await asPlanner(tenantId, batch[0].created_by_user_id, () =>
    prisma.$transaction(async (tx) => {
      // Deleting first locks the rows: a concurrent request waits here and then finds them gone,
      // so it can never write them again over a later manual edit.
      let claimed = 0;
      for (const ids of chunked(batch.map((row) => row.id))) {
        const { count } = await tx.laborRateChange.deleteMany({
          where: { tenant_id: tenantId, id: { in: ids } },
        });
        claimed += count;
      }
      if (claimed === 0) return;
      if (claimed !== batch.length) {
        throw new Error('Planned labor rates changed while being applied');
      }
      await writeRates(
        tx,
        tenantId,
        batch.flatMap((row) =>
          row.labor_operation_id
            ? [{ id: row.labor_operation_id, rate: row.hourly_rate }]
            : [],
        ),
        batch.flatMap((row) =>
          row.labor_category_id
            ? [{ id: row.labor_category_id, rate: row.hourly_rate }]
            : [],
        ),
      );
    }, RATE_TRANSACTION_OPTIONS),
  );
}

/** The planned rate of an operation that is valid on `date`, or null. */
export async function plannedOperationRate(
  prisma: PrismaService,
  tenantId: string,
  operationId: string,
  date: string,
): Promise<Prisma.Decimal | null> {
  const change = await prisma.laborRateChange.findFirst({
    where: {
      tenant_id: tenantId,
      labor_operation_id: operationId,
      valid_from: { lte: dbDate(date) },
    },
    orderBy: { valid_from: 'desc' },
    select: { hourly_rate: true },
  });
  return change?.hourly_rate ?? null;
}
