import type { Prisma } from '@prisma/client';
import { parseMoneyToCents } from '../import/migration-money.util.js';
import { csvEscape } from '../common/utils/csv-export.util.js';

export type LegacyOpenItemRow = {
  id: string;
  doc_no: string;
  doc_date: Date;
  due_date: Date | null;
  currency: string;
  gross_total: Prisma.Decimal;
  remaining_amount: Prisma.Decimal | null;
  customer_id: string | null;
  customer: {
    id: string;
    company_name: string | null;
    first_name: string | null;
    last_name: string | null;
  } | null;
  payload_json: Prisma.JsonValue;
  legal_hold: boolean;
};

export type LegacyOpenItemView = {
  id: string;
  customer_id: string | null;
  customer_name: string;
  doc_type: string;
  doc_no: string;
  doc_date: string;
  due_date: string | null;
  currency: string;
  original_amount: string;
  remaining_amount: string;
  overdue: boolean;
};

export type LegacyOpenItemCustomerTotal = {
  customer_id: string | null;
  customer_name: string;
  count: number;
  remaining_amount: string;
};

export type LegacyOpenItemCustomerOption = {
  customer_id: string;
  customer_name: string;
};

const day = (value: Date | null): string | null =>
  value ? value.toISOString().slice(0, 10) : null;

const money = (value: Prisma.Decimal | null): string =>
  value ? value.toFixed(2) : '0.00';

export function openItemCustomerName(row: LegacyOpenItemRow): string {
  const customer = row.customer;
  if (!customer) {
    return '';
  }
  return (
    customer.company_name?.trim() ||
    [customer.first_name, customer.last_name].filter(Boolean).join(' ')
  );
}

/** An item is overdue when it is a receivable (positive balance) and its due date lies before today. Credits and payments (negative balance) and a missing due date are never overdue. */
export function isOpenItemOverdue(
  dueDate: string | null,
  remaining: string,
  today: string,
): boolean {
  return (
    dueDate !== null && dueDate < today && parseMoneyToCents(remaining) > 0n
  );
}

export function toLegacyOpenItemView(
  row: LegacyOpenItemRow,
  today: string,
): LegacyOpenItemView {
  const payload = (row.payload_json ?? {}) as { item_type?: string };
  const remaining = money(row.remaining_amount);
  const due = day(row.due_date);
  return {
    id: row.id,
    customer_id: row.customer_id,
    customer_name: openItemCustomerName(row),
    doc_type: payload.item_type ?? '',
    doc_no: row.doc_no,
    doc_date: day(row.doc_date) as string,
    due_date: due,
    currency: row.currency,
    original_amount: money(row.gross_total),
    remaining_amount: remaining,
    overdue: isOpenItemOverdue(due, remaining, today),
  };
}

/** Decimal sum from the database as a two-decimal string; no rows sum to zero. */
export function sumToMoney(value: Prisma.Decimal | null): string {
  return value ? value.toFixed(2) : '0.00';
}

const CSV_HEADER = [
  'customer',
  'doc_type',
  'doc_no',
  'doc_date',
  'due_date',
  'currency',
  'original_amount',
  'remaining_amount',
  'overdue',
];

export const LEGACY_OPEN_ITEMS_CSV_HEADER = CSV_HEADER.join(',') + '\n';

/** Text cells are escaped against formula injection; amounts are written as generated. */
export function legacyOpenItemCsvLine(item: LegacyOpenItemView): string {
  return (
    [
      csvEscape(item.customer_name),
      item.doc_type,
      csvEscape(item.doc_no),
      item.doc_date,
      item.due_date ?? '',
      item.currency,
      item.original_amount,
      item.remaining_amount,
      item.overdue ? 'true' : 'false',
    ].join(',') + '\n'
  );
}
