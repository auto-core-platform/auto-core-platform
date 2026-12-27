import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

const dbDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

/**
 * AUT-3443: writes planned rates that have reached their day into the operation or category and
 * removes them. Repeating it is harmless: the same values are written again.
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
  if (due.length === 0) return;
  await prisma.$transaction(async (tx) => {
    for (const change of due) {
      await writeRate(tx, tenantId, change);
    }
    await tx.laborRateChange.deleteMany({
      where: { tenant_id: tenantId, id: { in: due.map((row) => row.id) } },
    });
  });
}

async function writeRate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  change: {
    labor_operation_id: string | null;
    labor_category_id: string | null;
    hourly_rate: Prisma.Decimal;
  },
) {
  if (change.labor_operation_id) {
    await tx.laborOperation.updateMany({
      where: { id: change.labor_operation_id, tenant_id: tenantId },
      data: { hourly_rate: change.hourly_rate },
    });
  } else if (change.labor_category_id) {
    await tx.laborCategory.updateMany({
      where: { id: change.labor_category_id, tenant_id: tenantId },
      data: { default_hourly_rate: change.hourly_rate },
    });
  }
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
