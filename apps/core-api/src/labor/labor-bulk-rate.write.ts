import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RateHolder } from './labor-bulk-rate.helpers.js';

export function bulkRateWhere(
  tenantId: string,
  filter: { categoryId?: string; search?: string },
): Prisma.LaborOperationWhereInput {
  return {
    tenant_id: tenantId,
    is_active: true,
    ...(filter.categoryId ? { category_id: filter.categoryId } : {}),
    ...(filter.search
      ? {
          OR: [
            { code: { contains: filter.search, mode: 'insensitive' } },
            { description: { contains: filter.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
}

/** Writes the new rates now, or plans them for `validFrom` (replacing that day's earlier plan). */
export async function writeBulkRate(
  prisma: PrismaService,
  tenantId: string,
  plan: { operations: RateHolder[]; categories: RateHolder[] },
  validFrom: string,
  today: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (validFrom <= today) {
      for (const { id, rate } of plan.operations) {
        await tx.laborOperation.updateMany({
          where: { id, tenant_id: tenantId },
          data: { hourly_rate: rate },
        });
      }
      for (const { id, rate } of plan.categories) {
        await tx.laborCategory.updateMany({
          where: { id, tenant_id: tenantId },
          data: { default_hourly_rate: rate },
        });
      }
      return;
    }
    const day = new Date(`${validFrom}T00:00:00.000Z`);
    await tx.laborRateChange.deleteMany({
      where: {
        tenant_id: tenantId,
        valid_from: day,
        OR: [
          { labor_operation_id: { in: plan.operations.map(({ id }) => id) } },
          { labor_category_id: { in: plan.categories.map(({ id }) => id) } },
        ],
      },
    });
    await tx.laborRateChange.createMany({
      data: [
        ...plan.operations.map(({ id, rate }) => ({
          tenant_id: tenantId,
          labor_operation_id: id,
          hourly_rate: rate,
          valid_from: day,
        })),
        ...plan.categories.map(({ id, rate }) => ({
          tenant_id: tenantId,
          labor_category_id: id,
          hourly_rate: rate,
          valid_from: day,
        })),
      ],
    });
  });
}
