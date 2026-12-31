import { jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import type { CollectiveScope } from './collective-invoice-source.js';

export const d = (value: string | number) => new Prisma.Decimal(value);

export const SCOPE: CollectiveScope = {
  tenantId: 'tenant-1',
  siteId: 'site-1',
  recipientCustomerId: 'customer-1',
  month: '2026-11',
};

/** The parts of the customer row the source, the fingerprint and the block read. */
export const recipientRow = (overrides: object = {}) => ({
  id: 'customer-1',
  type: 'COMPANY',
  company_name: 'Synthetic Bau GmbH',
  first_name: 'Max',
  last_name: 'Mustermann',
  address_street: 'Kundenstrasse 2',
  address_zip: '1020',
  address_city: 'Wien',
  address_country: 'AT',
  block_level: 'NONE',
  block_reason: null,
  show_parts_discount: true,
  ...overrides,
});

/** Four filters at 12.50, nothing returned. */
export const lineRow = (overrides: object = {}) => ({
  id: 'line-1',
  catalog_item_id: 'part-1',
  is_labor: false,
  description: 'Oil filter',
  part_number: 'OF-1',
  unit: 'Stk',
  quantity: d(4),
  unit_price: d('12.50'),
  line_discount_type: null,
  line_discount_value: null,
  net_amount: d('50.00'),
  tax_rate: d(20),
  revenue_group_id: null,
  revenue_group_name: null,
  returns: [] as { quantity: Prisma.Decimal }[],
  invoice_links: [] as {
    invoice_item: { credit_note_items: { quantity: Prisma.Decimal }[] };
  }[],
  ...overrides,
});

export const deliveryRow = (overrides: object = {}) => ({
  id: 'delivery-1',
  recipient_customer_id: 'customer-1',
  site_id: 'site-1',
  sales_order_id: 'order-1',
  delivery_number: 'LS-2026-000001',
  delivery_date: new Date('2026-11-03T00:00:00.000Z'),
  picked_up_by: null,
  sales_order: { order_number: 'SO-2026-001' },
  customer: recipientRow(),
  lines: [lineRow()],
  ...overrides,
});

export const siteRow = (overrides: object = {}) => ({
  id: 'site-1',
  name: 'Wien',
  timezone: 'Europe/Vienna',
  legal_entity_id: 'entity-1',
  legal_entity: { country_iso: 'AT' },
  ...overrides,
});

const reads = <T>(value: T) => jest.fn(async (_args: unknown) => value);

/** The three reads of the source. */
export function sourceDb(
  options: {
    recipient?: object;
    deliveries?: object[];
    country?: 'AT' | 'DE';
  } = {},
) {
  const { recipient = recipientRow(), country = 'AT' } = options;
  const { deliveries = [deliveryRow()] } = options;
  return {
    site: {
      findFirst: reads(siteRow({ legal_entity: { country_iso: country } })),
    },
    customer: { findFirst: reads(recipient) },
    salesDelivery: { findMany: reads(deliveries) },
  };
}

type GroupKey = { recipient_customer_id: string; site_id: string };

const sameGroup = (left: GroupKey, right: GroupKey) =>
  left.recipient_customer_id === right.recipient_customer_id &&
  left.site_id === right.site_id;

/** One row per recipient and site, as the database counts them. */
function countedGroups(deliveries: readonly GroupKey[]) {
  const groups: (GroupKey & { _count: { _all: number } })[] = [];
  for (const { recipient_customer_id, site_id } of deliveries) {
    const key = { recipient_customer_id, site_id };
    const group = groups.find((row) => sameGroup(row, key));
    if (group) group._count._all += 1;
    else groups.push({ ...key, _count: { _all: 1 } });
  }
  return groups;
}

/** The reads of the overview; the deliveries are filtered by the groups of the page. */
export function overviewDb(options: {
  recipients: object[];
  deliveries: ReturnType<typeof deliveryRow>[];
  sites?: object[];
}) {
  const { recipients, deliveries, sites = [siteRow()] } = options;
  return {
    site: { findMany: reads(sites) },
    customer: { findMany: reads(recipients) },
    salesDelivery: {
      groupBy: reads(countedGroups(deliveries)),
      findMany: jest.fn(async ({ where }: { where: { OR: GroupKey[] } }) =>
        deliveries.filter((row) =>
          where.OR.some((group) => sameGroup(row, group)),
        ),
      ),
    },
  };
}
