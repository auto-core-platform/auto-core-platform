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

export type LegacyOpenItemInstalmentView = {
  due_date: string;
  remaining_amount: string;
  overdue: boolean;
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
  /** Next instalment still to come; the earliest one when all are past. Falls back to due_date. */
  next_due_date: string | null;
  instalments: LegacyOpenItemInstalmentView[];
  overdue_instalment_count: number;
  overdue_amount: string;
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

type Instalment = { due_date: string; remaining_amount: string };

function readInstalments(payload: { instalments?: unknown }): Instalment[] {
  if (!Array.isArray(payload.instalments)) {
    return [];
  }
  return payload.instalments
    .flatMap((entry: Partial<Instalment> | null) =>
      typeof entry?.due_date === 'string' &&
      typeof entry.remaining_amount === 'string' &&
      parseMoneyToCents(entry.remaining_amount) !== 0n
        ? [
            {
              due_date: entry.due_date,
              remaining_amount: entry.remaining_amount,
            },
          ]
        : [],
    )
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
}

/** Paid instalments (remaining 0.00) are dropped when reading. The earliest open instalment decides: a receivable is overdue when it lies before today. */
export function instalmentOverdueState(
  instalments: Instalment[],
  today: string,
): { next: string | null; overdue: LegacyOpenItemInstalmentView[] } {
  const views = instalments.map((entry) => ({
    ...entry,
    overdue: entry.due_date < today,
  }));
  const upcoming = views.find((entry) => !entry.overdue);
  return {
    next: (upcoming ?? views[0])?.due_date ?? null,
    overdue: views.filter((entry) => entry.overdue),
  };
}

export function toLegacyOpenItemView(
  row: LegacyOpenItemRow,
  today: string,
): LegacyOpenItemView {
  const payload = (row.payload_json ?? {}) as {
    item_type?: string;
    instalments?: unknown;
  };
  const remaining = money(row.remaining_amount);
  const due = day(row.due_date);
  const instalments = readInstalments(payload);
  const state = instalmentOverdueState(instalments, today);
  const receivable = parseMoneyToCents(remaining) > 0n;
  const overdueCents = receivable
    ? state.overdue.reduce(
        (total, entry) => total + parseMoneyToCents(entry.remaining_amount),
        0n,
      )
    : 0n;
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
    overdue: isOpenItemOverdue(
      state.overdue[0]?.due_date ?? (instalments.length ? null : due),
      remaining,
      today,
    ),
    next_due_date: instalments.length ? state.next : due,
    instalments: instalments.map((entry) => ({
      ...entry,
      overdue: receivable && entry.due_date < today,
    })),
    overdue_instalment_count: receivable ? state.overdue.length : 0,
    overdue_amount: formatMoneyFromCents(overdueCents),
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
  'next_due_date',
  'overdue_instalments',
  'overdue_amount',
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
      item.next_due_date ?? '',
      `${item.overdue_instalment_count}/${item.instalments.length}`,
      item.overdue_amount,
    ].join(',') + '\n'
  );
}
