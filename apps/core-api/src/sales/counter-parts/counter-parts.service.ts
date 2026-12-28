import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, PurchaseOrderStatus, SalesOrderStatus } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { AtpService } from '../../inventory/atp.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { recordPurchaseCreateAudit } from '../../purchase/purchase-order-audit.helpers.js';
import {
  assertVendorOrderable,
  fetchAndValidateCatalogItems,
  toPurchaseOrderItemCreateData,
} from '../../purchase/purchase-order-guards.helpers.js';
import { createPurchaseOrderWithAllocatedNumber } from '../../purchase/purchase-order-number.util.js';
import { suggestedDeliveryData } from '../../purchase/purchase-order-delivery-suggestion.js';
import { lockSitesAndAssertActive } from '../../site/document-retarget.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
import {
  COUNTER_ORDER_STATUSES,
  customerDisplayName,
  NOT_YET_ISSUED,
  planShortages,
} from './counter-parts.helpers.js';
import {
  articleIds,
  COUNTER_ORDER_SELECT,
  loadFreeStock,
  type CounterOrder,
} from './counter-parts.loader.js';
import type {
  CounterDemandLineDto,
  CounterSupplierOrderResultDto,
  CreateCounterSupplierOrderDto,
} from './dto/counter-parts.dto.js';
import { assertCatalogItemsOrderable } from '../../inventory/catalog-item-lifecycle.js';

type Scope = { tenantId: string; siteId: string };

interface Shortage {
  order: CounterOrder;
  item: CounterOrder['items'][number];
  quantity: Prisma.Decimal;
}

/** The part of a demand line; the sales line carries what the article no longer says. */
function demandArticle(item: CounterOrder['items'][number]) {
  const article = item.catalog_item ?? {
    sku: '',
    name: item.description,
    unit: 'pcs',
    brand_id: null,
    cost_price: null,
  };
  return {
    catalogItemId: item.catalog_item_id as string,
    sku: article.sku,
    name: article.name,
    unit: article.unit,
    brandId: article.brand_id,
    suggestedUnitCost: article.cost_price?.toString() ?? null,
  };
}

/** Counter demand of the active site: confirmed sales order lines without enough stock (AUT-4512). */
@Injectable()
export class CounterPartsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AtpService) private readonly atp: AtpService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async demand(salesOrderId?: string): Promise<CounterDemandLineDto[]> {
    const shortages = await this.loadShortages(this.prisma, await this.scope());
    return shortages
      .filter(({ order }) => !salesOrderId || order.id === salesOrderId)
      .map(({ order, item, quantity }) => ({
        salesOrderItemId: item.id,
        salesOrderId: order.id,
        orderNumber: order.order_number,
        customerName: customerDisplayName(order.customer),
        ...demandArticle(item),
        shortageQuantity: quantity.toString(),
      }));
  }

  /** One draft supplier order for the chosen lines, which may belong to several customers. */
  async order(
    dto: CreateCounterSupplierOrderDto,
  ): Promise<CounterSupplierOrderResultDto> {
    const scope = await this.scope();
    const vendor = await this.prisma.vendor.findFirst({
      where: { id: dto.vendorId, tenant_id: scope.tenantId },
      include: { supportedBrands: true },
    });
    assertVendorOrderable(vendor);
    await this.assertVendorCarries(scope, dto, vendor);

    return this.prisma.$transaction(async (tx) => {
      // The site lock serializes counter orders, so two clerks cannot buy the same line twice.
      await lockSitesAndAssertActive(tx, scope.tenantId, [scope.siteId]);
      const shortages = new Map(
        (await this.loadShortages(tx, scope)).map((entry) => [
          entry.item.id,
          entry,
        ]),
      );
      const lines = dto.lines.map((line) => {
        const shortage = shortages.get(line.salesOrderItemId);
        if (!shortage) {
          throw new UnprocessableEntityException({
            code: 'SALES_PART_NOT_ORDERABLE',
            message: 'This sales order line needs no supplier order.',
          });
        }
        return {
          shortage,
          catalogItemId: shortage.item.catalog_item_id as string,
          quantity: shortage.quantity.toNumber(),
          unitCost: line.unitCost,
        };
      });
      await assertCatalogItemsOrderable(
        tx,
        scope.tenantId,
        lines.map((line) => line.catalogItemId),
      );
      const delivery = await suggestedDeliveryData(
        tx,
        { ...scope, vendorId: dto.vendorId },
        vendor,
      );
      const order = await createPurchaseOrderWithAllocatedNumber(
        tx,
        scope.tenantId,
        new Date(),
        (orderNumber) =>
          tx.purchaseOrder.create({
            data: {
              tenant_id: scope.tenantId,
              site_id: scope.siteId,
              vendor_id: dto.vendorId,
              order_number: orderNumber,
              status: PurchaseOrderStatus.DRAFT,
              ...delivery,
            },
          }),
      );
      const created = [];
      for (const [lineNo, line] of lines.entries()) {
        created.push(
          await tx.purchaseOrderItem.create({
            data: {
              ...toPurchaseOrderItemCreateData(
                scope.tenantId,
                line,
                order.id,
                lineNo,
              ),
              sales_order_id: line.shortage.order.id,
              sales_order_item_id: line.shortage.item.id,
            },
          }),
        );
      }
      await recordPurchaseCreateAudit(tx, 'PurchaseOrder', [order]);
      await recordPurchaseCreateAudit(tx, 'PurchaseOrderItem', created);
      return { purchaseOrderId: order.id, orderNumber: order.order_number };
    });
  }

  /** The brand rule of a manual supplier order (AUT-4351): another brand needs the user's confirmation. */
  private async assertVendorCarries(
    scope: Scope,
    dto: CreateCounterSupplierOrderDto,
    vendor: Parameters<typeof fetchAndValidateCatalogItems>[3],
  ): Promise<void> {
    const items = await this.prisma.salesOrderItem.findMany({
      where: {
        tenant_id: scope.tenantId,
        id: { in: dto.lines.map((line) => line.salesOrderItemId) },
      },
      select: { catalog_item_id: true },
    });
    const articles = [
      ...new Set(items.flatMap((item) => item.catalog_item_id ?? [])),
    ];
    await fetchAndValidateCatalogItems(
      this.prisma,
      scope.tenantId,
      articles.map((catalogItemId) => ({ catalogItemId })),
      vendor,
      undefined,
      dto.confirmOtherBrands,
    );
  }

  private async loadShortages(
    client: PrismaService | Prisma.TransactionClient,
    scope: Scope,
  ): Promise<Shortage[]> {
    const orders = await client.salesOrder.findMany({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        status: { in: [...COUNTER_ORDER_STATUSES] as SalesOrderStatus[] },
        ...NOT_YET_ISSUED,
        items: { some: { catalog_item_id: { not: null } } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: COUNTER_ORDER_SELECT,
    });
    if (orders.length === 0) return [];
    const free = await loadFreeStock(client, this.atp, {
      ...scope,
      itemIds: articleIds(orders),
    });
    const shortages = planShortages(
      orders.flatMap((order) => order.items),
      free,
    );
    if (shortages.size === 0) return [];
    return orders.flatMap((order) =>
      order.items.flatMap((item) => {
        const quantity = shortages.get(item.id);
        return quantity ? [{ order, item, quantity }] : [];
      }),
    );
  }

  private async scope(): Promise<Scope> {
    const siteId = await this.siteContext.getSiteId();
    if (!siteId) throw new NotFoundException('Site not found');
    return { tenantId: await this.tenantContext.getTenantId(), siteId };
  }
}
