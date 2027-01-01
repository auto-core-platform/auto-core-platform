import { NotFoundException } from '@nestjs/common';
import { SalesOrderStatus, type Customer, Prisma } from '@prisma/client';
import { monthRange } from '../delivery/delivery-groups.js';
import {
  OPEN_DELIVERY_LINE_SELECT,
  openNetOf,
  openQuantityOf,
} from '../delivery/sales-delivery-open.js';
import { collectivePreviewStale } from './collective-invoice-errors.js';
import { collectiveFingerprint } from './collective-invoice-fingerprint.js';

/**
 * Limits of one invoice; a larger group becomes several invoices. The PDF takes about 5 ms per line or heading and must
 * be done within the 15 seconds of the renderer (ADR-0055).
 */
export const MAX_DELIVERIES = 250;
export const MAX_LINES = 1000;

/** One group of the list "Geliefert, nicht abgerechnet". */
export interface CollectiveScope {
  tenantId: string;
  siteId: string;
  recipientCustomerId: string;
  /** YYYY-MM, calendar month of the site. */
  month: string;
}

export const SITE_SELECT = {
  id: true,
  name: true,
  timezone: true,
  legal_entity_id: true,
  legal_entity: { select: { country_iso: true } },
} satisfies Prisma.SiteSelect;

export const DELIVERY_SELECT = {
  id: true,
  recipient_customer_id: true,
  site_id: true,
  sales_order_id: true,
  delivery_number: true,
  delivery_date: true,
  picked_up_by: true,
  sales_order: { select: { order_number: true, payer_order_number: true } },
  customer: {
    select: {
      id: true,
      type: true,
      company_name: true,
      first_name: true,
      last_name: true,
      block_level: true,
      block_reason: true,
    },
  },
  lines: {
    orderBy: { position: 'asc' },
    select: {
      ...OPEN_DELIVERY_LINE_SELECT,
      id: true,
      catalog_item_id: true,
      is_labor: true,
      description: true,
      part_number: true,
      unit: true,
      unit_price: true,
      line_discount_type: true,
      line_discount_value: true,
      revenue_group_id: true,
      revenue_group_name: true,
      sales_order_item_id: true,
      sales_order_item: { select: { line_kind: true, linked_line_id: true } },
    },
  },
} satisfies Prisma.SalesDeliverySelect;

export type CollectiveSite = Prisma.SiteGetPayload<{
  select: typeof SITE_SELECT;
}>;

export type StoredDelivery = Prisma.SalesDeliveryGetPayload<{
  select: typeof DELIVERY_SELECT;
}>;

export type OpenDeliveryLine = StoredDelivery['lines'][number] & {
  openQuantity: Prisma.Decimal;
  openNet: Prisma.Decimal;
};

export type OpenDelivery = Omit<StoredDelivery, 'lines'> & {
  lines: OpenDeliveryLine[];
  /** Net of what came back, also of the lines that are left out. */
  returnedNet: Prisma.Decimal;
};

/** The deliveries of one invoice. */
export interface CollectivePart {
  fingerprint: string;
  deliveries: OpenDelivery[];
}

export interface CollectiveSource {
  scope: CollectiveScope;
  site: CollectiveSite;
  /** Read once; every check and the snapshot use this row. */
  recipient: Customer;
  parts: CollectivePart[];
}

const returnedNetOf = (lines: StoredDelivery['lines']): Prisma.Decimal =>
  lines.reduce(
    (sum, line) => sum.add(line.net_amount).sub(openNetOf(line)),
    new Prisma.Decimal(0),
  );

/** Only what is still open; a line is always billed with its whole open quantity. */
export function openDeliveriesOf(
  deliveries: readonly StoredDelivery[],
): OpenDelivery[] {
  return deliveries
    .map((delivery) => ({
      ...delivery,
      returnedNet: returnedNetOf(delivery.lines),
      lines: delivery.lines
        .map((line) => ({
          ...line,
          openQuantity: openQuantityOf(line),
          openNet: openNetOf(line),
        }))
        .filter((line) => line.openQuantity.gt(0)),
    }))
    .filter((delivery) => delivery.lines.length > 0);
}

/** Whole deliveries in the given order; a delivery is never divided. */
export function splitDeliveries<T extends { lines: readonly unknown[] }>(
  deliveries: readonly T[],
): T[][] {
  const parts: T[][] = [];
  let lineCount = 0;
  for (const delivery of deliveries) {
    const current = parts.at(-1);
    const fits =
      current !== undefined &&
      current.length < MAX_DELIVERIES &&
      lineCount + delivery.lines.length <= MAX_LINES;
    if (fits) {
      current.push(delivery);
      lineCount += delivery.lines.length;
    } else {
      parts.push([delivery]);
      lineCount = delivery.lines.length;
    }
  }
  return parts;
}

/** The invoices of one scope. The deliveries must be ordered by date and number, or the fingerprint differs. */
export function toCollectiveSource(
  scope: CollectiveScope,
  site: CollectiveSite,
  recipient: Customer,
  deliveries: readonly StoredDelivery[],
): CollectiveSource {
  return {
    scope,
    site,
    recipient,
    parts: splitDeliveries(openDeliveriesOf(deliveries)).map((part) => ({
      fingerprint: collectiveFingerprint(scope, recipient, part),
      deliveries: part,
    })),
  };
}

/**
 * Everything that is billable for the scope. `claimedOrderIds` are orders the caller has already set to INVOICED in its
 * own transaction.
 */
export async function loadCollectiveSource(
  db: Prisma.TransactionClient,
  scope: CollectiveScope,
  claimedOrderIds?: string[],
): Promise<CollectiveSource> {
  const { tenantId, siteId, recipientCustomerId, month } = scope;
  const site = await db.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: SITE_SELECT,
  });
  if (!site) throw new NotFoundException('Site not found');
  const recipient = await db.customer.findFirst({
    where: { id: recipientCustomerId, tenant_id: tenantId },
  });
  if (!recipient) throw new NotFoundException('Customer not found');
  const deliveries = await db.salesDelivery.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      legal_entity_id: site.legal_entity_id,
      recipient_customer_id: recipientCustomerId,
      delivery_date: monthRange(month),
      sales_order: claimedOrderIds
        ? {
            OR: [
              { status: SalesOrderStatus.DELIVERED },
              { id: { in: claimedOrderIds } },
            ],
          }
        : { status: SalesOrderStatus.DELIVERED },
    },
    orderBy: [{ delivery_date: 'asc' }, { delivery_number: 'asc' }],
    select: DELIVERY_SELECT,
  });
  return toCollectiveSource(scope, site, recipient, deliveries);
}

/** The part the user saw, or 409 when it is not the same any more. */
export function requirePart(
  source: CollectiveSource,
  fingerprint: string,
): CollectivePart {
  const part = source.parts.find((row) => row.fingerprint === fingerprint);
  if (!part) throw collectivePreviewStale();
  return part;
}
