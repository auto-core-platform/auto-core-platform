import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { assertPersistedSiteId } from '../../site/document-retarget.helpers.js';
import { AtpService } from '../../inventory/atp.service.js';
import { loadFreeStock } from '../../sales/counter-parts/counter-parts.loader.js';
import { priceParts } from '../../parts-pricing/parts-pricing.load.js';
import { loadSiteVatRate } from '../vehicle-sale-vat.js';
import type { VehicleSaleAccessoryDto } from '../dto/vehicle-sale-internal-order.dto.js';
import { onlyVisibleCatalogItems } from '../../inventory/catalog-item-lifecycle.js';

const RESULT_LIMIT = 20;

function searchWhere(
  tenantId: string,
  search: string,
): Prisma.CatalogItemWhereInput {
  if (!search) return { tenant_id: tenantId };
  return {
    tenant_id: tenantId,
    OR: [
      { name: { contains: search, mode: 'insensitive' } },
      { sku: { contains: search, mode: 'insensitive' } },
    ],
  };
}

/** Articles a salesperson can put on a sale: free stock of the sale's site and the buyer's sales price. */
@Injectable()
export class VehicleSaleAccessoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly atp: AtpService,
  ) {}

  async search(
    saleId: string,
    search: string | undefined,
  ): Promise<VehicleSaleAccessoryDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const sale = await this.prisma.vehicleSale.findFirst({
      where: { id: saleId, tenant_id: tenantId, site_id: { in: siteIds } },
      select: { site_id: true, customer_id: true, vehicle_id: true },
    });
    if (!sale) {
      throw new NotFoundException({
        code: 'VEHICLE_SALE_NOT_FOUND',
        message: `Vehicle sale ${saleId} not found`,
      });
    }
    const siteId = assertPersistedSiteId(
      sale.site_id,
      'Vehicle sale site ownership is required',
    );
    const items = await this.prisma.catalogItem.findMany({
      where: onlyVisibleCatalogItems(
        tenantId,
        searchWhere(tenantId, search?.trim() ?? ''),
      ),
      select: { id: true, sku: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: RESULT_LIMIT,
    });
    if (items.length === 0) return [];
    const itemIds = items.map((item) => item.id);
    const [free, prices, vatRate] = await Promise.all([
      loadFreeStock(this.prisma, this.atp, { tenantId, siteId, itemIds }),
      priceParts(
        this.prisma,
        tenantId,
        { customerId: sale.customer_id, siteId, vehicleId: sale.vehicle_id },
        itemIds,
      ),
      loadSiteVatRate(this.prisma, tenantId, siteId),
    ]);
    const hundred = new Prisma.Decimal(100);
    return items.map((item) => {
      const price = prices.get(item.id);
      const gross = price
        ? price.unitPrice
            .mul(hundred.sub(price.discountPercent))
            .mul(hundred.add(vatRate))
            .div(hundred.mul(hundred))
        : new Prisma.Decimal(0);
      return {
        catalog_item_id: item.id,
        sku: item.sku,
        name: item.name,
        free_stock: (free.get(item.id) ?? new Prisma.Decimal(0)).toString(),
        unit_price_gross: gross
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
          .toFixed(2),
      };
    });
  }
}
