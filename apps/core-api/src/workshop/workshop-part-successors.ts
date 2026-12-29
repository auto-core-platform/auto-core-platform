import { NotFoundException } from '@nestjs/common';
import { WorkshopLineItemType } from '@prisma/client';
import {
  loadPartSuccessors,
  toCatalogPart,
} from '../catalog/catalog-part-successors.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * AUT-4058: for each superseded part on an order, the last part of its chain with stock and bin of the active site.
 * Keyed by the old part, so a line finds its successor by its article.
 */
export async function loadOrderPartSuccessors(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  orderId: string,
) {
  const order = await prisma.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { id: true },
  });
  if (!order) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  const lines = await prisma.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      type: WorkshopLineItemType.PART,
      catalog_item_id: { not: null },
      workshop_task: { tenant_id: tenantId, workshop_order_id: orderId },
    },
    select: { catalog_item_id: true },
  });
  const superseded = await prisma.catalogItem.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: [...new Set(lines.flatMap((l) => l.catalog_item_id ?? []))] },
      superseded_by_id: { not: null },
    },
    select: { id: true, superseded_by_id: true },
  });
  const successors = await loadPartSuccessors(
    prisma,
    tenantId,
    siteId,
    superseded,
  );
  return {
    data: [...successors].map(([catalogItemId, successor]) => ({
      catalogItemId,
      // The order pages show no purchase prices.
      successor: { ...toCatalogPart(successor), costPrice: null },
    })),
  };
}
