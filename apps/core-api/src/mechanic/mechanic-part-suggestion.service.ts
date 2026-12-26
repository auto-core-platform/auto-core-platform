import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { MechanicPartSuggestionDto } from './dto/request-part.dto.js';
import { MechanicSiteAccessService } from './mechanic-site-access.service.js';
import { assertTaskAccessible } from './mechanic-task-access.js';
import { NON_SELLABLE_LOCATION_TYPES } from '../inventory/non-sellable-location-types.js';
import { onlyVisibleCatalogItems } from '../inventory/catalog-item-lifecycle.js';

const MIN_QUERY_LENGTH = 2;
const MAX_SUGGESTIONS = 8;

/**
 * AUT-1484: catalog suggestions while a mechanic types a part request. Tenant scoped, availability
 * is derived from the order's site only, and no prices or quantities leave the server (ADR-0014 §6.3).
 */
@Injectable()
export class MechanicPartSuggestionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteAccess: MechanicSiteAccessService,
  ) {}

  async search(
    mechanicId: string,
    taskId: string,
    rawQuery: string,
  ): Promise<MechanicPartSuggestionDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const task = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      select: {
        id: true,
        mechanic_id: true,
        bay_id: true,
        workshop_order: {
          select: { mechanic_id: true, bay_id: true, site_id: true },
        },
      },
    });
    assertTaskAccessible(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );

    const query = rawQuery.trim();
    if (query.length < MIN_QUERY_LENGTH) {
      return [];
    }
    // Same site as the reservation of the request (the order's site), not the session's active site.
    const siteId = task.workshop_order.site_id;

    const words = query.split(/\s+/).filter(Boolean).slice(0, 5);
    const items = await this.prisma.catalogItem.findMany({
      where: onlyVisibleCatalogItems(tenantId, {
        tenant_id: tenantId,
        superseded_by_id: null,
        AND: words.map((word) => ({
          OR: [
            { sku: { contains: word, mode: 'insensitive' as const } },
            { name: { contains: word, mode: 'insensitive' as const } },
            { ean: { contains: word, mode: 'insensitive' as const } },
          ],
        })),
      }),
      select: { id: true, sku: true, name: true, ean: true },
      orderBy: { sku: 'asc' },
      take: MAX_SUGGESTIONS,
    });
    if (items.length === 0) {
      return [];
    }

    const stocks = await this.prisma.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId ?? '',
        catalog_item_id: { in: items.map((item) => item.id) },
        location: { type: { notIn: NON_SELLABLE_LOCATION_TYPES } },
      },
      select: {
        catalog_item_id: true,
        quantity_on_hand: true,
        quantity_reserved: true,
      },
    });
    const available = new Map<string, Prisma.Decimal>();
    for (const stock of stocks) {
      const free = stock.quantity_on_hand.minus(stock.quantity_reserved);
      available.set(
        stock.catalog_item_id,
        (available.get(stock.catalog_item_id) ?? new Prisma.Decimal(0)).plus(
          free,
        ),
      );
    }

    return items.map((item) => ({
      sku: item.sku,
      name: item.name,
      ean: item.ean,
      inStock: (available.get(item.id) ?? new Prisma.Decimal(0)).gt(0),
    }));
  }
}
