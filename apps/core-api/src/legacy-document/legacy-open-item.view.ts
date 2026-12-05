import type { Prisma } from '@prisma/client';
import {
  formatMoneyFromCents,
  parseMoneyToCents,
} from '../import/migration-money.util.js';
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

/** An item is overdue when it still has a balance and its due date lies before today. A missing due date is never overdue. */
export function isOpenItemOverdue(
  dueDate: string | null,
  remaining: string,
  today: string,
): boolean {
  return (
    dueDate !== null && dueDate < today && parseMoneyToCents(remaining) !== 0n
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

/** Signed per-customer and overall sums, in integer cents. */
export function totalOpenItems(items: LegacyOpenItemView[]): {
  remaining_amount: string;
  by_customer: LegacyOpenItemCustomerTotal[];
} {
  const groups = new Map<
    string,
    LegacyOpenItemCustomerTotal & { cents: bigint }
  >();
  let overall = 0n;
  for (const item of items) {
    const cents = parseMoneyToCents(item.remaining_amount);
    overall += cents;
    const key = item.customer_id ?? '';
    const group = groups.get(key) ?? {
      customer_id: item.customer_id,
      customer_name: item.customer_name,
      count: 0,
      remaining_amount: '0.00',
      cents: 0n,
    };
    group.count += 1;
    group.cents += cents;
    group.remaining_amount = formatMoneyFromCents(group.cents);
    groups.set(key, group);
  }
  return {
    remaining_amount: formatMoneyFromCents(overall),
    by_customer: [...groups.values()].map((group) => ({
      customer_id: group.customer_id,
      customer_name: group.customer_name,
      count: group.count,
      remaining_amount: group.remaining_amount,
    })),
  };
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

/** Text cells are escaped against formula injection; amounts are written as generated. */
export function legacyOpenItemsCsv(items: LegacyOpenItemView[]): string {
  const lines = items.map((item) =>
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
    ].join(','),
  );
  return [CSV_HEADER.join(','), ...lines].join('\n') + '\n';
}
