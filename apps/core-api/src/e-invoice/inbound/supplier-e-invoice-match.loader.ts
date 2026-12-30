import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import { compactDocumentNumber } from '../../common/utils/document-search.util.js';
import { MAX_SUPERSESSION_HOPS } from '../../inventory/inventory-chain-ends.js';
import {
  complainedUnits,
  DELIVERY_RECEIPT_SELECT,
  receiptDeliveries,
} from '../../purchase/purchase-receipt-deliveries.js';
import {
  type MatchOrderLine,
  type MatchPool,
  partCode,
} from './supplier-e-invoice-match.js';

import Decimal = Prisma.Decimal;

type MatchScope = {
  tenantId: string;
  vendorId: string;
  legalEntityId: string;
  /** Sites of the caller; an order without a site or elsewhere is never offered. */
  siteIds: string[];
  /** Quantities as they are without this bill; its own order lines always stay in the pool. */
  billId?: string;
};

/** What the comparison shows of an order line. */
export type OrderLineFacts = {
  received: Prisma.Decimal;
  billedElsewhere: Prisma.Decimal;
  /** Null without a price that was agreed. */
  unitPrice: Prisma.Decimal | null;
};

type LoadedMatchPool = MatchPool & {
  facts: ReadonlyMap<string, OrderLineFacts>;
};

export async function loadMatchPool(
  db: Prisma.TransactionClient,
  scope: MatchScope,
): Promise<LoadedMatchPool> {
  const [lines, known] = await Promise.all([
    loadOpenOrderLines(db, scope),
    loadKnownNumbers(db, scope),
  ]);
  const chainCodes = await loadChainCodes(
    db,
    scope,
    lines.map((line) => line.catalog_item.id),
  );
  const complained = await complainedUnits(db, scope.tenantId, lines);
  return {
    lines: lines.map((line): MatchOrderLine => ({
      itemId: line.id,
      orderNumbers: orderNumbersOf(line.purchase_order),
      deliveryNotes: compactSet(
        receiptDeliveries([
          ...line.receipt_lines,
          ...(complained.get(line.id) ?? []),
        ]).map((delivery) => delivery.deliveryNoteNumber),
      ),
      partCodes: new Set(partCodesOf(line.catalog_item)),
      chainCodes: chainCodes.get(line.catalog_item.id) ?? new Set<string>(),
      unit: line.catalog_item.unit,
    })),
    ...known,
    facts: new Map(
      lines.map((line) => [
        line.id,
        {
          received: line.quantity_received,
          billedElsewhere: billedElsewhere(line),
          unitPrice: line.cost_estimated ? null : line.unit_cost,
        },
      ]),
    ),
  };
}

const compactSet = (values: Array<string | null>): Set<string> =>
  new Set(values.flatMap((value) => compactDocumentNumber(value ?? '') || []));

const ORDER_NUMBERS_SELECT = {
  order_number: true,
  order_uploads: { select: { portal_order_number: true } },
} satisfies Prisma.PurchaseOrderSelect;

const orderNumbersOf = (
  order: Prisma.PurchaseOrderGetPayload<{
    select: typeof ORDER_NUMBERS_SELECT;
  }>,
): Set<string> =>
  compactSet([
    order.order_number,
    ...order.order_uploads.map((upload) => upload.portal_order_number),
  ]);

const partSelect = ({ tenantId, vendorId }: MatchScope) =>
  ({
    id: true,
    sku: true,
    ean: true,
    unit: true,
    vendorArticles: {
      where: { tenant_id: tenantId, vendor_id: vendorId },
      select: { vendor_article_no: true },
    },
  }) as const satisfies Prisma.CatalogItemSelect;

type PartRow = Prisma.CatalogItemGetPayload<{
  select: ReturnType<typeof partSelect>;
}>;

const partCodesOf = (part: PartRow): string[] =>
  [
    part.sku,
    part.ean,
    ...part.vendorArticles.map((article) => article.vendor_article_no),
  ].flatMap((value) => partCode(value) ?? []);

/** The order lines that `getUnbilledReceipts` offers for a bill, limited to the caller's sites. */
async function loadOpenOrderLines(
  db: Prisma.TransactionClient,
  scope: MatchScope,
) {
  const { tenantId, billId } = scope;
  const ownLines = { purchase_invoice_id: billId ?? '' };
  const rows = await db.purchaseOrderItem.findMany({
    where: {
      tenant_id: tenantId,
      purchase_order: {
        vendor_id: scope.vendorId,
        site_id: { in: scope.siteIds },
        site: { legal_entity_id: scope.legalEntityId },
      },
      OR: [
        { quantity_received: { gt: 0 } },
        {
          purchase_order: {
            status: {
              in: [PurchaseOrderStatus.SENT, PurchaseOrderStatus.PARTIAL],
            },
          },
        },
        ...(billId ? [{ purchase_invoice_lines: { some: ownLines } }] : []),
      ],
    },
    select: {
      id: true,
      quantity: true,
      quantity_received: true,
      quantity_invoiced: true,
      purchase_order: { select: { status: true } },
      purchase_invoice_lines: { where: ownLines, select: { quantity: true } },
    },
  });
  const openIds = rows
    .filter((row) => row.purchase_invoice_lines.length > 0 || isOpen(row))
    .map((row) => row.id);
  return db.purchaseOrderItem.findMany({
    where: { tenant_id: tenantId, id: { in: openIds } },
    select: {
      id: true,
      quantity_received: true,
      quantity_invoiced: true,
      unit_cost: true,
      cost_estimated: true,
      catalog_item: { select: partSelect(scope) },
      purchase_order: { select: ORDER_NUMBERS_SELECT },
      purchase_invoice_lines: { where: ownLines, select: { quantity: true } },
      receipt_lines: {
        where: { tenant_id: tenantId, receipt: { reversed_at: null } },
        select: {
          quantity: true,
          receipt: { select: DELIVERY_RECEIPT_SELECT },
        },
      },
    },
    orderBy: { id: 'asc' },
  });
}

type BilledRow = {
  quantity_invoiced: Prisma.Decimal;
  purchase_invoice_lines: Array<{ quantity: Prisma.Decimal }>;
};

const billedElsewhere = (row: BilledRow): Decimal =>
  row.purchase_invoice_lines.reduce(
    (rest, line) => rest.minus(line.quantity),
    new Decimal(row.quantity_invoiced),
  );

/** Delivered and not billed, or still to come on a sent order and not billed. */
export function isOpen(
  row: BilledRow & {
    quantity: Prisma.Decimal;
    quantity_received: Prisma.Decimal;
    purchase_order: { status: PurchaseOrderStatus };
  },
): boolean {
  const billed = billedElsewhere(row);
  if (row.quantity_received.gt(billed)) return true;
  const { status } = row.purchase_order;
  return (
    (status === PurchaseOrderStatus.SENT ||
      status === PurchaseOrderStatus.PARTIAL) &&
    row.quantity.gt(Decimal.max(row.quantity_received, billed))
  );
}

/**
 * Every order and delivery number of the vendor in the tenant, also of other sites. They only say that a
 * text names an order; nothing about these orders is returned.
 */
async function loadKnownNumbers(
  db: Prisma.TransactionClient,
  { tenantId, vendorId }: MatchScope,
): Promise<Pick<MatchPool, 'knownOrderNumbers' | 'knownDeliveryNotes'>> {
  const [orders, receipts] = await Promise.all([
    // site-scope-exempt: numbers only, so that a text naming an order of another site stays open (AUT-4302)
    db.purchaseOrder.findMany({
      where: { tenant_id: tenantId, vendor_id: vendorId },
      select: ORDER_NUMBERS_SELECT,
    }),
    db.purchaseReceipt.findMany({
      where: {
        tenant_id: tenantId,
        purchase_order: { vendor_id: vendorId },
        delivery_note_number: { not: null },
        reversed_at: null,
      },
      select: { delivery_note_number: true },
    }),
  ]);
  return {
    knownOrderNumbers: new Set(
      orders.flatMap((order) => [...orderNumbersOf(order)]),
    ),
    knownDeliveryNotes: compactSet(
      receipts.map((receipt) => receipt.delivery_note_number),
    ),
  };
}

/** Codes of all predecessors and all successors per ordered part. */
async function loadChainCodes(
  db: Prisma.TransactionClient,
  scope: MatchScope,
  orderedIds: string[],
): Promise<Map<string, Set<string>>> {
  const [successors, predecessors] = await Promise.all([
    walkChain(orderedIds, (ids) => successorLinks(db, scope.tenantId, ids)),
    walkChain(orderedIds, (ids) => predecessorLinks(db, scope.tenantId, ids)),
  ]);
  const relatives = (id: string) => [
    ...(successors.get(id) ?? []),
    ...(predecessors.get(id) ?? []),
  ];
  const parts = await db.catalogItem.findMany({
    where: {
      tenant_id: scope.tenantId,
      id: { in: [...new Set(orderedIds.flatMap(relatives))] },
    },
    select: partSelect(scope),
  });
  const codes = new Map(parts.map((part) => [part.id, partCodesOf(part)]));
  return new Map(
    orderedIds.map((id) => [
      id,
      new Set(relatives(id).flatMap((relative) => codes.get(relative) ?? [])),
    ]),
  );
}

/** Pairs of a part and the next one of its chain. */
type ChainLinks = Array<readonly [from: string, to: string]>;

type Walk = { startId: string; ends: string[]; seen: Set<string> };

/** Follows the chain of every part at once, one read per hop; a circle ends where it closes. */
export async function walkChain(
  startIds: readonly string[],
  readLinks: (ids: string[]) => Promise<ChainLinks>,
): Promise<Map<string, Set<string>>> {
  const walks: Walk[] = [...new Set(startIds)].map((startId) => ({
    startId,
    ends: [startId],
    seen: new Set([startId]),
  }));
  let active = walks;
  for (
    let hop = 0;
    active.length > 0 && hop < MAX_SUPERSESSION_HOPS;
    hop += 1
  ) {
    const ends = [...new Set(active.flatMap((walk) => walk.ends))];
    const links = groupLinks(await readLinks(ends));
    for (const walk of active) advance(walk, links);
    active = active.filter((walk) => walk.ends.length > 0);
  }
  return new Map(
    walks.map(({ startId, seen }) => [
      startId,
      new Set([...seen].filter((id) => id !== startId)),
    ]),
  );
}

function groupLinks(links: ChainLinks): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const [from, to] of links) {
    grouped.set(from, [...(grouped.get(from) ?? []), to]);
  }
  return grouped;
}

function advance(walk: Walk, links: ReadonlyMap<string, string[]>): void {
  walk.ends = walk.ends
    .flatMap((id) => links.get(id) ?? [])
    .filter((id) => !walk.seen.has(id));
  for (const id of walk.ends) walk.seen.add(id);
}

async function successorLinks(
  db: Prisma.TransactionClient,
  tenantId: string,
  ids: string[],
): Promise<ChainLinks> {
  const rows = await db.catalogItem.findMany({
    where: { tenant_id: tenantId, id: { in: ids } },
    select: { id: true, superseded_by_id: true },
  });
  return rows.flatMap((row) =>
    row.superseded_by_id ? [[row.id, row.superseded_by_id] as const] : [],
  );
}

async function predecessorLinks(
  db: Prisma.TransactionClient,
  tenantId: string,
  ids: string[],
): Promise<ChainLinks> {
  const rows = await db.catalogItem.findMany({
    where: { tenant_id: tenantId, superseded_by_id: { in: ids } },
    select: { id: true, superseded_by_id: true },
  });
  return rows.flatMap((row) =>
    row.superseded_by_id ? [[row.superseded_by_id, row.id] as const] : [],
  );
}
