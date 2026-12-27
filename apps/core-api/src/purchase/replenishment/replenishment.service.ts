import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SiteContextService } from '../../common/services/site-context.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { AtpService } from '../../inventory/atp.service.js';
import { loadSiteAvailability } from '../../inventory/catalog-item-stock-level.js';
import { isWholeNumberUnit } from '../../inventory/stock-quantity-unit.js';
import { loadVendorHints } from '../../parts-requisition/parts-requisition-lifecycle.vendor-hints.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { loadFreeIncoming } from './replenishment-supply.js';
import type { ReplenishmentLineDto } from './dto/replenishment-response.dto.js';
import { formatUnitPrice } from '../../common/utils/unit-price.js';

const ZERO = new Prisma.Decimal(0);

/** Stock articles to reorder at the active site (AUT-3142). */
@Injectable()
export class ReplenishmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly atpService: AtpService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  /**
   * Articles whose available plus free incoming quantity is below the minimum, with the quantity that
   * fills them up again. Replaced and deactivated articles are not reordered.
   */
  async findProposals(): Promise<ReplenishmentLineDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const levels = await this.prisma.catalogItemStockLevel.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item: {
          tenant_id: tenantId,
          superseded_by_id: null,
          // A deactivated part cannot be ordered (AUT-3143).
          deactivated_at: null,
        },
      },
      select: {
        catalog_item_id: true,
        min_quantity: true,
        refill_to: true,
        catalog_item: {
          select: {
            sku: true,
            name: true,
            unit: true,
            cost_price: true,
            brand_id: true,
            brand: { select: { name: true } },
          },
        },
      },
      orderBy: [{ catalog_item: { sku: 'asc' } }, { id: 'asc' }],
    });
    if (levels.length === 0) return [];

    const itemIds = levels.map((level) => level.catalog_item_id);
    const [available, incoming] = await Promise.all([
      loadSiteAvailability(this.prisma, this.atpService, {
        tenantId,
        siteId,
        itemIds,
      }),
      loadFreeIncoming(this.prisma, tenantId, siteId, itemIds),
    ]);
    const short = levels.flatMap((level) => {
      const stock = available.get(level.catalog_item_id) ?? ZERO;
      const onOrder = incoming.get(level.catalog_item_id) ?? ZERO;
      const covered = stock.add(onOrder);
      if (!covered.lt(level.min_quantity)) return [];
      const missing = (level.refill_to ?? level.min_quantity).sub(covered);
      const quantity = isWholeNumberUnit(level.catalog_item.unit)
        ? missing.ceil()
        : missing;
      return [{ level, stock, onOrder, quantity }];
    });

    const hintsFor = await loadVendorHints(
      this.prisma,
      tenantId,
      siteId,
      short.map(({ level }) => ({
        catalog_item_id: level.catalog_item_id,
        catalog_item: { brand_id: level.catalog_item.brand_id },
      })),
    );

    return short.map(({ level, stock, onOrder, quantity }) => {
      const item = level.catalog_item;
      const hints = hintsFor(level.catalog_item_id, item.brand_id);
      return {
        catalogItemId: level.catalog_item_id,
        sku: item.sku,
        name: item.name,
        unit: item.unit,
        brandId: item.brand_id,
        brandName: item.brand?.name ?? null,
        available: stock.toNumber(),
        onOrder: onOrder.toNumber(),
        minStock: Number(level.min_quantity),
        refillTo: level.refill_to === null ? null : Number(level.refill_to),
        quantity: quantity.toNumber(),
        suggestedUnitCost: item.cost_price?.gt(0)
          ? formatUnitPrice(item.cost_price)
          : null,
        ...hints,
      };
    });
  }
}
