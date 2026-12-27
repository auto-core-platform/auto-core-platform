import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RateHolder } from './labor-bulk-rate.helpers.js';
import {
  chunked,
  RATE_TRANSACTION_OPTIONS,
  writeRates,
} from './labor-rate-write.js';
import { findLaborOperationMatches } from './labor-operation-match.js';

export async function bulkRateWhere(
  prisma: PrismaService,
  tenantId: string,
  filter: { categoryId?: string; search?: string },
) {
  const where = {
    tenant_id: tenantId,
    is_active: true,
    ...(filter.categoryId ? { category_id: filter.categoryId } : {}),
  };
  const search = filter.search?.trim();
  if (!search) return where;
  // The same matches the list shows for this search (AUT-3452).
  const matches = await findLaborOperationMatches(prisma, {
    where,
    query: search,
  });
  return { ...where, id: { in: matches.map((match) => match.id) } };
}

/** With a search, only the categories of the matched work values are part of the change. */
export function bulkCategoryWhere(
  filter: { categoryId?: string; search?: string },
  operations: { category_id: string | null }[],
): Prisma.LaborCategoryWhereInput {
  if (filter.search) {
    return { id: { in: operations.flatMap((row) => row.category_id ?? []) } };
  }
  return filter.categoryId ? { id: { in: [filter.categoryId] } } : {};
}

interface BulkRatePlan {
  operations: RateHolder[];
  categories: RateHolder[];
  selectedOperationIds: string[];
  selectedCategoryIds: string[];
}

/** The earlier plans for `validFrom` that this change replaces or withdraws. */
function plansOf(tenantId: string, plan: BulkRatePlan, day: Date) {
  const where = { tenant_id: tenantId, valid_from: day };
  return [
    ...chunked(plan.selectedOperationIds).map((ids) => ({
      ...where,
      labor_operation_id: { in: ids },
    })),
    ...chunked(plan.selectedCategoryIds).map((ids) => ({
      ...where,
      labor_category_id: { in: ids },
    })),
  ];
}

const dbDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

export async function countReplacedPlans(
  prisma: PrismaService,
  tenantId: string,
  plan: BulkRatePlan,
  validFrom: string,
  today: string,
): Promise<number> {
  if (validFrom <= today) return 0;
  let total = 0;
  for (const where of plansOf(tenantId, plan, dbDate(validFrom))) {
    total += await prisma.laborRateChange.count({ where });
  }
  return total;
}

/** Writes the new rates now, or plans them for `validFrom` (replacing that day's earlier plan). */
export async function writeBulkRate(
  prisma: PrismaService,
  tenantId: string,
  plan: BulkRatePlan,
  validFrom: string,
  today: string,
  userId?: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (validFrom <= today) {
      await writeRates(tx, tenantId, plan.operations, plan.categories);
      return;
    }
    const day = dbDate(validFrom);
    for (const where of plansOf(tenantId, plan, day)) {
      await tx.laborRateChange.deleteMany({ where });
    }
    const planned = {
      tenant_id: tenantId,
      valid_from: day,
      created_by_user_id: userId,
    };
    await tx.laborRateChange.createMany({
      data: [
        ...plan.operations.map(({ id, rate }) => ({
          ...planned,
          labor_operation_id: id,
          hourly_rate: rate,
        })),
        ...plan.categories.map(({ id, rate }) => ({
          ...planned,
          labor_category_id: id,
          hourly_rate: rate,
        })),
      ],
    });
  }, RATE_TRANSACTION_OPTIONS);
}
