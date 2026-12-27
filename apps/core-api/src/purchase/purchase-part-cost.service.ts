import { BadRequestException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { toVendorCosts } from '../inventory/inventory-item.transform.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PurchasePartCostDto } from './dto/purchase-part-cost.dto.js';

/** One search page of the order and bill part suggestions. */
const MAX_PART_COST_ITEMS = 100;

/** Purchase prices of the parts someone is about to order or bill (AUT-3137). */
@Injectable()
export class PurchasePartCostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async find(itemIds: string | undefined): Promise<PurchasePartCostDto[]> {
    const ids = parseItemIds(itemIds);
    if (ids.length === 0) return [];
    const tenantId = await this.tenantContext.getTenantId();
    const items = await this.prisma.catalogItem.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: {
        id: true,
        cost_price: true,
        vendorArticles: {
          where: { tenant_id: tenantId, last_cost: { not: null } },
          select: { vendor_id: true, last_cost: true, updatedAt: true },
        },
      },
    });
    return items.map((item) => ({
      catalogItemId: item.id,
      cost_price: item.cost_price == null ? null : Number(item.cost_price),
      vendor_costs: toVendorCosts(item.vendorArticles),
    }));
  }
}

function parseItemIds(value: string | undefined): string[] {
  const ids = [
    ...new Set(
      (value ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id.length > 0),
    ),
  ];
  if (ids.length > MAX_PART_COST_ITEMS || !ids.every((id) => isUUID(id))) {
    throw new BadRequestException(
      `itemIds must be up to ${MAX_PART_COST_ITEMS} comma-separated UUIDs`,
    );
  }
  return ids;
}
