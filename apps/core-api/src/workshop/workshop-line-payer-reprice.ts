import { Prisma } from '@prisma/client';
import type { ReplaceWorkshopTaskLineItemsDto } from './dto/replace-workshop-task-line-items.dto.js';
import type { TaskPriceScope } from './workshop-payer-prices.load.js';
import {
  pricingBearers,
  repriceApprovedLines,
} from './workshop-payer-prices.js';

async function payerTerms(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
): Promise<Map<string, string>> {
  const lines = await tx.workshopTaskLineItem.findMany({
    where: { tenant_id: scope.tenantId, workshop_task_id: scope.taskId },
    select: { id: true, cost_bearer: true, customer_share_pct: true },
  });
  return new Map(
    lines.map((line) => [
      line.id,
      `${line.cost_bearer}:${Number(line.customer_share_pct ?? 0)}`,
    ]),
  );
}

/**
 * AUT-4062: a line save that moves a line to another payer or share reprices it as a warranty approval does,
 * so the rate of the former payer does not stay. The caller syncs the payer labor rates afterwards.
 */
export async function replaceRepricingMovedLines(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  items: ReplaceWorkshopTaskLineItemsDto['items'],
  replace: () => Promise<unknown>,
): Promise<void> {
  if (items.every((item) => item.costBearer === undefined)) {
    await replace();
    return;
  }
  const before = await payerTerms(tx, scope);
  const former = await pricingBearers(tx, scope);
  await replace();
  const after = await payerTerms(tx, scope);
  const moved = [...before.keys()].filter(
    (id) => after.has(id) && after.get(id) !== before.get(id),
  );
  if (moved.length === 0) return;
  await repriceApprovedLines(tx, scope, moved, former, new Set());
}
