import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { assertStockQuantityValid } from '../inventory/stock-quantity-unit.js';
import type { CallerAccess } from './stock-transfer-access.types.js';

/** The workshop order of a request must belong to the transfer destination site the caller may access (S33). */
export async function assertWorkshopOrderUsable(
  tx: Prisma.TransactionClient,
  access: CallerAccess,
  workshopOrderId: string,
  toSiteId: string,
): Promise<void> {
  if (!access.accessBySite.has(toSiteId)) {
    throw new BadRequestException(
      'The workshop order does not belong to the destination site.',
    );
  }
  const order = await tx.workshopOrder.findFirst({
    where: {
      tenant_id: access.tenantId,
      id: workshopOrderId,
      site_id: toSiteId,
    },
    select: { id: true },
  });
  if (!order) {
    throw new BadRequestException(
      'The workshop order does not exist at the destination site.',
    );
  }
}

/** Every requested part belongs to the tenant; piece parts take whole quantities only. */
export async function assertRequestedParts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lines: ReadonlyArray<{ catalogItemId: string; requestedQty: number }>,
) {
  const catalogItemIds = [...new Set(lines.map((l) => l.catalogItemId))];
  const items = await tx.catalogItem.findMany({
    where: { tenant_id: tenantId, id: { in: catalogItemIds } },
    select: { id: true, unit: true, sku: true, name: true },
  });
  if (items.length !== catalogItemIds.length) {
    throw new BadRequestException(
      'One or more catalog items do not exist in this tenant.',
    );
  }
  const unitById = new Map(items.map((item) => [item.id, item.unit]));
  for (const line of lines) {
    assertStockQuantityValid({
      unit: unitById.get(line.catalogItemId),
      quantity: line.requestedQty,
    });
  }
  return new Map(items.map((item) => [item.id, item]));
}
