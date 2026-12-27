import { normalizeLocationCode } from '../../../inventory/location-mutation.helpers.js';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  BadRequestError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { openPickQuantity } from '../../../sales/sales-order/sales-pick.helpers.js';
import { loadScopeIds } from './storage-scope.js';

/** Parts modules accept stock-enabled location types only (ADR-0044 section 4). */
const STOCK_TYPES = ['bin', 'staging_tote'] as const;
const MAX_SUCCESSOR_HOPS = 5;
const OPEN_RESERVATION = { status: 'OPEN', kind: 'ON_HAND' } as const;

export type ScannerArticle = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  ean: string | null;
  externalArticleId: string | null;
  oemNumbers: string[];
};

export type ScannerStockRow = {
  storageCode: string;
  storageName: string;
  onHand: Prisma.Decimal;
  reserved: Prisma.Decimal;
};

export type ScannerReservation = {
  /** `W` workshop order, `S` sales order pick. */
  kind: 'W' | 'S';
  orderNumber: string;
  customerName: string;
  quantity: Prisma.Decimal;
};

export type ScannerArticleView = ScannerArticle & {
  storages: ScannerStockRow[];
  reservations: ScannerReservation[];
};

const articleSelect = {
  id: true,
  sku: true,
  name: true,
  unit: true,
  ean: true,
  external_article_id: true,
  oem_numbers: true,
  superseded_by_id: true,
} satisfies Prisma.CatalogItemSelect;

type ArticleRow = Prisma.CatalogItemGetPayload<{
  select: typeof articleSelect;
}>;

export function oemList(value: Prisma.JsonValue | null): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.length > 0)
    : [];
}

function toArticle(row: ArticleRow): ScannerArticle {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    unit: row.unit,
    ean: row.ean,
    externalArticleId: row.external_article_id,
    oemNumbers: oemList(row.oem_numbers),
  };
}

export function customerName(customer: {
  company_name: string | null;
  first_name: string;
  last_name: string;
}): string {
  return (
    customer.company_name?.trim() ||
    `${customer.first_name} ${customer.last_name}`.trim()
  );
}

/**
 * Read side of `GetArticles` and `GetStorageInfo` (ADR-0044 sections 4 and 5). Runs inside the explicit-site
 * context of `ScannerSiteRunner`, so every query is tenant-scoped, and narrows to the request's site and
 * warehouse root itself. It only reads: no ledger row and no stock row is written.
 */
@Injectable()
export class ScannerArticleReadService {
  constructor(private readonly prisma: PrismaService) {}

  /** Articles a barcode identifies, with their stock and open reservations in the target's scope. */
  async findByBarcode(
    barcode: string | undefined,
    target: ScannerSiteTarget,
  ): Promise<ScannerArticleView[]> {
    const code = barcode?.trim();
    if (!code) {
      throw new BadRequestError('Barcode is required');
    }
    const matches = await this.matchBarcode(code);
    const articles = await this.resolveSuccessors(matches);
    if (articles.length === 0) {
      throw new NotFoundError('Article not found');
    }
    const scope = await this.scope(target);
    return this.withStock(articles, target.siteId, scope);
  }

  /** One article by id with its stock and open reservations in the target's scope (write results). */
  async viewById(
    itemId: string,
    target: ScannerSiteTarget,
  ): Promise<ScannerArticleView> {
    const row = await this.prisma.catalogItem.findFirst({
      where: { id: itemId },
      select: articleSelect,
    });
    if (!row) {
      throw new NotFoundError('Article not found');
    }
    const scope = await this.scope(target);
    const [view] = await this.withStock([row], target.siteId, scope);
    return view;
  }

  /** Every article with on-hand stock in one storage location of the target's scope. */
  async storageContents(
    storageCode: string | undefined,
    target: ScannerSiteTarget,
  ): Promise<{
    storage: { code: string; name: string };
    articles: (ScannerArticle & { stock: ScannerStockRow })[];
  }> {
    const code = storageCode?.trim();
    if (!code) {
      throw new BadRequestError('Storage code is required');
    }
    const scope = await this.scope(target);
    const location = await this.prisma.storageLocation.findFirst({
      where: {
        site_id: target.siteId,
        code: normalizeLocationCode(code),
        deletedAt: null,
        type: { in: [...STOCK_TYPES] },
      },
      select: { id: true, code: true, name: true },
    });
    if (!location || !scope.has(location.id)) {
      throw new NotFoundError('Storage not found');
    }
    const stocks = await this.prisma.inventoryStock.findMany({
      where: {
        site_id: target.siteId,
        location_id: location.id,
        quantity_on_hand: { gt: 0 },
      },
      select: {
        quantity_on_hand: true,
        quantity_reserved: true,
        catalog_item: { select: articleSelect },
      },
      orderBy: { catalog_item: { sku: 'asc' } },
    });
    return {
      storage: { code: location.code, name: location.name },
      articles: stocks.map((s) => ({
        ...toArticle(s.catalog_item),
        stock: {
          storageCode: location.code,
          storageName: location.name,
          onHand: s.quantity_on_hand,
          reserved: s.quantity_reserved,
        },
      })),
    };
  }

  /** Exact `sku`, then `ean`, then OEM number: the first stage with a hit wins and returns all its hits. */
  private async matchBarcode(code: string): Promise<ArticleRow[]> {
    const stages: Prisma.CatalogItemWhereInput[] = [
      { sku: code },
      { ean: code },
      { oem_numbers: { array_contains: [code] } },
    ];
    for (const where of stages) {
      const rows = await this.prisma.catalogItem.findMany({
        where,
        select: articleSelect,
        orderBy: { sku: 'asc' },
      });
      if (rows.length > 0) {
        return rows;
      }
    }
    return [];
  }

  /** A superseded article stands for its successor; the chain is followed to its end. */
  private async resolveSuccessors(rows: ArticleRow[]): Promise<ArticleRow[]> {
    const resolved = new Map<string, ArticleRow>();
    for (const start of rows) {
      let current: ArticleRow | null = start;
      for (
        let hops = 0;
        current?.superseded_by_id && hops < MAX_SUCCESSOR_HOPS;
        hops += 1
      ) {
        current = await this.prisma.catalogItem.findFirst({
          where: { id: current.superseded_by_id },
          select: articleSelect,
        });
      }
      if (current) {
        resolved.set(current.id, current);
      }
    }
    return [...resolved.values()];
  }

  private async scope(target: ScannerSiteTarget): Promise<Set<string>> {
    return loadScopeIds(this.prisma, target.siteId, target.warehouseLocationId);
  }

  private async withStock(
    rows: ArticleRow[],
    siteId: string,
    scope: Set<string>,
  ): Promise<ScannerArticleView[]> {
    const ids = rows.map((r) => r.id);
    const stocks = await this.prisma.inventoryStock.findMany({
      where: {
        site_id: siteId,
        catalog_item_id: { in: ids },
        location_id: { in: [...scope] },
        quantity_on_hand: { gt: 0 },
        location: { type: { in: [...STOCK_TYPES] }, deletedAt: null },
      },
      select: {
        catalog_item_id: true,
        quantity_on_hand: true,
        quantity_reserved: true,
        location: { select: { code: true, name: true } },
      },
      orderBy: { location: { code: 'asc' } },
    });
    const reservations = await this.prisma.partsReservation.findMany({
      where: {
        ...OPEN_RESERVATION,
        workshop_task_line_item: {
          catalog_item_id: { in: ids },
          workshop_task: { workshop_order: { site_id: siteId } },
        },
        OR: [{ location_id: null }, { location_id: { in: [...scope] } }],
      },
      select: {
        quantity: true,
        workshop_task_line_item: {
          select: {
            catalog_item_id: true,
            workshop_task: {
              select: {
                workshop_order: {
                  select: {
                    order_number: true,
                    customer: {
                      select: {
                        company_name: true,
                        first_name: true,
                        last_name: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const picks = await this.prisma.salesOrderItemPick.findMany({
      where: {
        site_id: siteId,
        catalog_item_id: { in: ids },
      },
      select: {
        catalog_item_id: true,
        quantity: true,
        released_quantity: true,
        consumed_quantity: true,
        sales_order_item: {
          select: {
            sales_order: {
              select: {
                order_number: true,
                customer: {
                  select: {
                    company_name: true,
                    first_name: true,
                    last_name: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const salesReservations =
      await this.prisma.salesOrderItemReservation.findMany({
        where: { site_id: siteId, catalog_item_id: { in: ids } },
        select: {
          catalog_item_id: true,
          quantity: true,
          sales_order_item: {
            select: {
              sales_order: {
                select: {
                  order_number: true,
                  customer: {
                    select: {
                      company_name: true,
                      first_name: true,
                      last_name: true,
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      });
    return rows.map((row) => ({
      ...toArticle(row),
      storages: stocks
        .filter((s) => s.catalog_item_id === row.id)
        .map((s) => ({
          storageCode: s.location.code,
          storageName: s.location.name,
          onHand: s.quantity_on_hand,
          reserved: s.quantity_reserved,
        })),
      reservations: [
        ...reservations
          .filter((r) => r.workshop_task_line_item.catalog_item_id === row.id)
          .map((r): ScannerReservation => {
            const order =
              r.workshop_task_line_item.workshop_task.workshop_order;
            return {
              kind: 'W',
              orderNumber: order.order_number,
              customerName: order.customer ? customerName(order.customer) : '',
              quantity: r.quantity,
            };
          }),
        ...[
          ...picks.map((p) => ({ ...p, quantity: openPickQuantity(p) })),
          ...salesReservations,
        ]
          .filter((p) => p.catalog_item_id === row.id)
          .map((p): ScannerReservation => ({
            kind: 'S',
            orderNumber: p.sales_order_item.sales_order.order_number,
            customerName: p.sales_order_item.sales_order.customer
              ? customerName(p.sales_order_item.sales_order.customer)
              : '',
            quantity: p.quantity,
          }))
          .filter((r) => r.quantity.gt(0)),
      ],
    }));
  }
}
