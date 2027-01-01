import { Prisma } from '@prisma/client';
import type {
  InvoiceSnapshotOrderingCustomer,
  InvoiceSnapshotV2,
  InvoiceSnapshotV2Item,
} from './invoice-snapshot-v2.js';
import { isInvoiceSnapshotV2 } from './invoice-snapshot-v2.validation.js';

export const COLLECTIVE_SNAPSHOT_SCHEMA_VERSION = 3;

/** A delivery note the invoice bills. No name of the person who collected the goods: that is erasable data. */
export type InvoiceSnapshotV3Delivery = {
  id: string;
  number: string;
  /** YYYY-MM-DD */
  date: string;
  sales_order_id: string;
  order_number: string;
  /** AUT-4910: the customer's order number. */
  customer_order_number?: string;
  /** Absent when it is the recipient. */
  ordering_customer?: InvoiceSnapshotOrderingCustomer;
};

type InvoiceSnapshotV3Item = InvoiceSnapshotV2Item & {
  delivery_id: string;
  delivery_line_id: string;
};

/** AUT-4537: the frozen collective invoice. Its lines have fixed nets and name their delivery. */
export type InvoiceSnapshotV3 = Omit<
  InvoiceSnapshotV2,
  'schema_version' | 'items'
> & {
  schema_version: typeof COLLECTIVE_SNAPSHOT_SCHEMA_VERSION;
  origin: 'COLLECTIVE_COUNTER';
  /** YYYY-MM */
  billing_month: string;
  billing_time_zone: string;
  source_fingerprint: string;
  deliveries: InvoiceSnapshotV3Delivery[];
  items: InvoiceSnapshotV3Item[];
};

/** What an ordinary (v2) and a collective (v3) snapshot have in common. */
export type IssuedInvoiceSnapshot = Omit<
  InvoiceSnapshotV2,
  'schema_version'
> & {
  schema_version: 2 | 3;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const hasStrings = (record: Record<string, unknown>, keys: string[]) =>
  keys.every((key) => typeof record[key] === 'string');

const isDelivery = (value: unknown): value is InvoiceSnapshotV3Delivery =>
  isRecord(value) &&
  hasStrings(value, ['id', 'number', 'date', 'sales_order_id', 'order_number']);

const isDeliveryList = (value: unknown): value is InvoiceSnapshotV3Delivery[] =>
  Array.isArray(value) && value.length > 0 && value.every(isDelivery);

/** Every line must belong to a delivery of the snapshot, or the PDF would leave it out. */
function hasDeliveryPerLine(deliveries: unknown, items: unknown): boolean {
  if (!isDeliveryList(deliveries) || !Array.isArray(items)) return false;
  const known = new Set(deliveries.map((delivery) => delivery.id));
  return items.every(
    (item: unknown) =>
      isRecord(item) &&
      hasStrings(item, ['id', 'net', 'delivery_line_id']) &&
      known.has(item.delivery_id as string),
  );
}

export const isInvoiceSnapshotV3 = (
  value: unknown,
): value is InvoiceSnapshotV3 =>
  isRecord(value) &&
  value.schema_version === COLLECTIVE_SNAPSHOT_SCHEMA_VERSION &&
  value.origin === 'COLLECTIVE_COUNTER' &&
  hasStrings(value, [
    'billing_month',
    'billing_time_zone',
    'source_fingerprint',
  ]) &&
  hasDeliveryPerLine(value.deliveries, value.items) &&
  // Everything else is checked as strictly as on an ordinary invoice.
  isInvoiceSnapshotV2({ ...value, schema_version: 2 });

/** For readers that work the same for ordinary and collective invoices. */
export const isIssuedInvoiceSnapshot = (
  value: unknown,
): value is IssuedInvoiceSnapshot =>
  isInvoiceSnapshotV2(value) || isInvoiceSnapshotV3(value);

/** The nets of a collective invoice by item id; null for every other invoice, whose nets are computed. */
export function frozenNetsOf(
  snapshot: unknown,
): Map<string, Prisma.Decimal> | null {
  if (!isInvoiceSnapshotV3(snapshot)) return null;
  return new Map(
    snapshot.items.map((item) => [item.id, new Prisma.Decimal(item.net)]),
  );
}
