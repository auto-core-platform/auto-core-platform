import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import { NOT_YET_ISSUED } from '../../../sales/counter-parts/counter-parts.helpers.js';
import { openPickQuantity } from '../../../sales/sales-order/sales-pick.helpers.js';
import { customerName } from '../articles/scanner-article-read.service.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { storagesByItem } from './order-bins.js';
import type {
  OrderLineView,
  OrderStorageView,
  OrderView,
} from './order-view.js';

/** Statuses the scanner offers: a confirmed or started order whose invoice is not issued yet. */
export const SALES_ELIGIBLE = ['CONFIRMED', 'IN_PROGRESS'] as const;
const MAX_SUMMARIES = 200;
const ZERO = new Prisma.Decimal(0);
/** The system pick location of a site (ADR-0044 section 10). */
const PICK_LOCATION_CODE = 'KOM';

const salesSelect = {
  id: true,
  order_number: true,
  status: true,
  createdAt: true,
  customer: {
    select: { company_name: true, first_name: true, last_name: true },
  },
  items: {
    where: { catalog_item_id: { not: null } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      quantity: true,
      catalog_item: {
        select: {
          id: true,
          sku: true,
          name: true,
          unit: true,
          ean: true,
          external_article_id: true,
          oem_numbers: true,
        },
      },
      reservations: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          quantity: true,
          location: { select: { code: true, name: true } },
        },
      },
      picks: {
        select: {
          quantity: true,
          released_quantity: true,
          consumed_quantity: true,
        },
      },
    },
  },
} satisfies Prisma.SalesOrderSelect;

type SalesRow = Prisma.SalesOrderGetPayload<{ select: typeof salesSelect }>;

/** Where a sales order is shown to the scanner: its site, an open status and no issued invoice. */
export const salesVisible = (
  target: ScannerSiteTarget,
): Prisma.SalesOrderWhereInput => ({
  site_id: target.siteId,
  status: { in: [...SALES_ELIGIBLE] },
  ...NOT_YET_ISSUED,
  invoice_only: false,
});

function oemList(value: Prisma.JsonValue | null): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.length > 0)
    : [];
}

/** Sales orders as contract orders: lines with an article only, `ActualQuantity` = picked − released. */
export async function loadSalesViews(
  prisma: PrismaService,
  where: Prisma.SalesOrderWhereInput,
  target: ScannerSiteTarget,
  take?: number,
): Promise<OrderView[]> {
  const rows = await prisma.salesOrder.findMany({
    where: { ...where, site_id: target.siteId, ...salesVisible(target) },
    select: salesSelect,
    orderBy: { createdAt: 'desc' },
    take: take ?? MAX_SUMMARIES,
  });
  const itemIds = rows.flatMap((row) =>
    row.items.flatMap((item) =>
      item.catalog_item ? [item.catalog_item.id] : [],
    ),
  );
  const bins = await storagesByItem(prisma, itemIds, target);
  return rows.map((row) => toSalesView(row, bins));
}

/**
 * AUT-3363: the bins holding the line's own reservation come first, with what is held plus what is free there;
 * the other free bins follow. Without this a fully reserved part would name no bin at all.
 */
export function lineStorages(
  reservations: SalesRow['items'][number]['reservations'],
  free: OrderStorageView[],
): OrderStorageView[] {
  const own = new Map<string, OrderStorageView>();
  for (const { quantity, location } of reservations) {
    const held = own.get(location.code)?.quantity ?? ZERO;
    own.set(location.code, { ...location, quantity: held.add(quantity) });
  }
  const others: OrderStorageView[] = [];
  for (const bin of free) {
    const held = own.get(bin.code);
    if (held) {
      own.set(bin.code, { ...held, quantity: held.quantity.add(bin.quantity) });
    } else {
      others.push(bin);
    }
  }
  return [...own.values(), ...others];
}

function toSalesView(
  row: SalesRow,
  bins: Awaited<ReturnType<typeof storagesByItem>>,
): OrderView {
  const lines = row.items.flatMap((item): OrderLineView[] => {
    const article = item.catalog_item;
    if (!article) {
      return [];
    }
    const actual = item.picks.reduce(
      (sum, pick) => sum.add(openPickQuantity(pick)),
      ZERO,
    );
    return [
      {
        id: item.id,
        jobId: '',
        sku: article.sku,
        externalArticleId: article.external_article_id,
        name: article.name,
        unit: article.unit,
        ean: article.ean,
        oemNumbers: oemList(article.oem_numbers),
        target: item.quantity,
        actual,
        issuable: item.quantity.sub(actual),
        awaiting: ZERO,
        storages: lineStorages(item.reservations, bins.get(article.id) ?? []),
        actualStorageCodes: actual.gt(0) ? [PICK_LOCATION_CODE] : [],
      },
    ];
  });
  return {
    kind: 'sales',
    id: row.id,
    orderNumber: row.order_number,
    status: row.status,
    customerName: customerName(row.customer),
    createdAt: row.createdAt,
    stagingLocationId: null,
    jobs: [],
    lines,
  };
}
