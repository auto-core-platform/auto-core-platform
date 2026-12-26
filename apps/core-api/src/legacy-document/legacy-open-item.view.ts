import type { Prisma } from '@prisma/client';
import {
  formatMoneyFromCents,
  parseMoneyToCents,
} from '../import/migration-money.util.js';
import { daysOverdue } from '../finance/receivables/receivables-bucket.js';

export type LegacyOpenItemRow = {
  id: string;
  doc_no: string;
  doc_date: Date;
  due_date: Date | null;
  currency: string;
  gross_total: Prisma.Decimal;
  remaining_amount: Prisma.Decimal | null;
  customer_id: string | null;
  legal_entity_id: string | null;
  legal_entity: { name: string } | null;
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
  legal_entity_id: string | null;
  legal_entity_name: string;
  doc_type: string;
  doc_no: string;
  doc_date: string;
  /** The date shown and sorted by: earliest open instalment, else the item's due date. */
  due_date: string | null;
  currency: string;
  original_amount: string;
  remaining_amount: string;
  overdue: boolean;
  /** Days since the earliest open instalment, else the due date; 0 when not overdue. */
  days_overdue: number;
  /** Next instalment still to come; the earliest one when all are past. Falls back to due_date. */
  next_due_date: string | null;
  instalments: LegacyOpenItemInstalmentView[];
  overdue_instalment_count: number;
  overdue_amount: string;
};

export type LegacyOpenItemLegalEntity = {
  legal_entity_id: string;
  name: string;
  as_of: string | null;
  count: number;
  remaining_amount: string;
  overdue_amount: string;
};

const day = (value: Date | null): string | null =>
  value ? value.toISOString().slice(0, 10) : null;

const money = (value: Prisma.Decimal | null): string =>
  value ? value.toFixed(2) : '0.00';

export function openItemCustomerName(
  row: Pick<LegacyOpenItemRow, 'customer'>,
): string {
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

/** Overdue money: the overdue instalments, or the whole remaining amount of an overdue item without open instalments. */
function overdueCents(
  overdue: boolean,
  remaining: string,
  instalments: Instalment[],
  overdueInstalments: Instalment[],
): bigint {
  if (!overdue) {
    return 0n;
  }
  if (instalments.length === 0) {
    return parseMoneyToCents(remaining);
  }
  return overdueInstalments.reduce(
    (total, entry) => total + parseMoneyToCents(entry.remaining_amount),
    0n,
  );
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
  const receivable = parseMoneyToCents(remaining) > 0n;
  // Same rule as the SQL column: a receivable counts only instalments with an open amount.
  const deciding = receivable
    ? instalments.filter(
        (entry) => parseMoneyToCents(entry.remaining_amount) > 0n,
      )
    : instalments;
  const state = instalmentOverdueState(deciding, today);
  const decidingDay =
    state.overdue[0]?.due_date ?? (deciding.length ? null : due);
  const overdue = isOpenItemOverdue(decidingDay, remaining, today);
  return {
    id: row.id,
    customer_id: row.customer_id,
    customer_name: openItemCustomerName(row),
    legal_entity_id: row.legal_entity_id,
    legal_entity_name: row.legal_entity?.name ?? '',
    doc_type: payload.item_type ?? '',
    doc_no: row.doc_no,
    doc_date: day(row.doc_date) as string,
    // Same rule as the `instalment_due_date ?? due_date` the list is sorted by.
    due_date:
      instalments.find(
        (entry) => parseMoneyToCents(entry.remaining_amount) > 0n,
      )?.due_date ?? due,
    currency: row.currency,
    original_amount: money(row.gross_total),
    remaining_amount: remaining,
    overdue,
    days_overdue: overdue && decidingDay ? daysOverdue(decidingDay, today) : 0,
    next_due_date: deciding.length ? state.next : due,
    instalments: instalments.map((entry) => ({
      ...entry,
      overdue:
        receivable &&
        parseMoneyToCents(entry.remaining_amount) > 0n &&
        entry.due_date < today,
    })),
    overdue_instalment_count: receivable ? state.overdue.length : 0,
    overdue_amount: formatMoneyFromCents(
      overdueCents(overdue, remaining, deciding, state.overdue),
    ),
  };
}

/**
 * Overdue part of an item the SQL overdue filter matched, in cents: its past instalments, or the whole
 * remaining amount when it has no open instalments.
 */
export function overdueCentsOf(
  row: Pick<LegacyOpenItemRow, 'remaining_amount' | 'payload_json'>,
  today: string,
): bigint {
  const open = readInstalments(
    (row.payload_json ?? {}) as { instalments?: unknown },
  ).filter((entry) => parseMoneyToCents(entry.remaining_amount) > 0n);
  const due = open.length
    ? open.filter((entry) => entry.due_date < today)
    : [{ remaining_amount: money(row.remaining_amount) }];
  return due.reduce(
    (total, entry) => total + parseMoneyToCents(entry.remaining_amount),
    0n,
  );
}

/** Decimal sum from the database as a two-decimal string; no rows sum to zero. */
export function sumToMoney(value: Prisma.Decimal | null): string {
  return value ? value.toFixed(2) : '0.00';
}
