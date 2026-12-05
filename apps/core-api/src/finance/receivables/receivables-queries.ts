import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { invoiceBalanceSql } from './invoice-balance.js';
import {
  andSql,
  receivablesRelationSql,
  receivablesWhere,
  type ReceivablesFilter,
} from './receivables-filter.js';
import {
  orderBySql,
  type ReceivablesSort,
  type SortDirection,
} from './receivables-keyset.js';

export type ReceivablesQueryContext = {
  tenantId: string;
  siteIds: readonly string[];
  today: string;
  filter: ReceivablesFilter;
};

export type ReceivableRow = {
  id: string;
  invoice_number: string | null;
  status: string;
  date_day: Date;
  due_day: Date;
  currency: string;
  customer_id: string;
  customer_name: string;
  customer_type: string;
  legal_entity_id: string | null;
  legal_entity_name: string | null;
  site_id: string | null;
  site_name: string | null;
  gross: Prisma.Decimal;
  credited: Prisma.Decimal;
  paid: Prisma.Decimal;
  pending: Prisma.Decimal;
  outstanding: Prisma.Decimal;
  signed_balance: Prisma.Decimal;
  days_overdue: number;
  bucket: string;
  last_payment_date: Date | null;
};

export type CustomerAggregateRow = {
  id: string;
  customer_name: string;
  customer_type: string;
  open_total: Prisma.Decimal;
  overdue_total: Prisma.Decimal;
  oldest_due_day: Date | null;
  invoice_count: number;
  non_eur_invoice_count: number;
  not_due: Prisma.Decimal;
  days_1_30: Prisma.Decimal;
  days_31_60: Prisma.Decimal;
  days_61_90: Prisma.Decimal;
  days_91_plus: Prisma.Decimal;
};

export type SummaryBucketRow = {
  bucket: string;
  invoice_count: number;
  outstanding: Prisma.Decimal;
};

function relation(context: ReceivablesQueryContext): Prisma.Sql {
  return receivablesRelationSql(
    context.tenantId,
    invoiceBalanceSql(context.tenantId),
  );
}

function daysOverdueSql(today: string): Prisma.Sql {
  return Prisma.sql`GREATEST(0, (${today}::date - r.due_day))`;
}

/** Bucket labels computed from the same day arithmetic as `bucketForDaysOverdue`. */
function bucketSql(today: string): Prisma.Sql {
  const days = daysOverdueSql(today);
  return Prisma.sql`(CASE
    WHEN ${days} = 0 THEN 'NOT_DUE'
    WHEN ${days} <= 30 THEN 'DAYS_1_30'
    WHEN ${days} <= 60 THEN 'DAYS_31_60'
    WHEN ${days} <= 90 THEN 'DAYS_61_90'
    ELSE 'DAYS_91_PLUS' END)`;
}

const EUR = Prisma.sql`r.currency = 'EUR'`;

export function pageSql(
  context: ReceivablesQueryContext,
  sort: ReceivablesSort,
  keyset: Prisma.Sql | null,
  take: number,
): Prisma.Sql {
  const conditions = receivablesWhere(
    context.filter,
    context.siteIds,
    context.today,
  );
  if (keyset) conditions.push(keyset);
  const tenantId = context.tenantId;
  return Prisma.sql`
    SELECT
      r.*,
      s.name AS site_name,
      le.name AS legal_entity_name,
      ${daysOverdueSql(context.today)}::int AS days_overdue,
      ${bucketSql(context.today)} AS bucket,
      lp.last_payment_date
    FROM (
      SELECT r.* FROM (${relation(context)}) r
      WHERE ${andSql(conditions)}
      ORDER BY ${orderBySql(sort)}
      LIMIT ${take}
    ) r
    LEFT JOIN sites s ON s.id = r.site_id AND s.tenant_id = ${tenantId}
    LEFT JOIN legal_entities le
      ON le.id = r.legal_entity_id AND le.tenant_id = ${tenantId}
    LEFT JOIN LATERAL (
      SELECT MAX(COALESCE(
        bt.booking_date,
        p.external_receipt_date,
        ((p."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Vienna')::date
      )) AS last_payment_date
      FROM payments p
      LEFT JOIN bank_transactions bt
        ON bt.tenant_id = ${tenantId} AND bt.id = p.bank_transaction_id
      WHERE p.tenant_id = ${tenantId}
        AND p.invoice_id = r.id
        AND p.status IN ('SETTLED'::"PaymentStatus", 'SETTLED_EXTERNAL'::"PaymentStatus")
    ) lp ON true
    ORDER BY ${orderBySql(sort)}
  `;
}

export function countSql(context: ReceivablesQueryContext): Prisma.Sql {
  const conditions = receivablesWhere(
    context.filter,
    context.siteIds,
    context.today,
  );
  return Prisma.sql`
    SELECT COUNT(*)::int AS total FROM (${relation(context)}) r
    WHERE ${andSql(conditions)}
  `;
}

export function summarySql(context: ReceivablesQueryContext): Prisma.Sql {
  const conditions = receivablesWhere(
    context.filter,
    context.siteIds,
    context.today,
  );
  return Prisma.sql`
    SELECT
      ${bucketSql(context.today)} AS bucket,
      COUNT(*) FILTER (WHERE ${EUR})::int AS invoice_count,
      COALESCE(SUM(r.outstanding) FILTER (WHERE ${EUR}), 0) AS outstanding
    FROM (${relation(context)}) r
    WHERE ${andSql(conditions)}
    GROUP BY 1
  `;
}

export function nonEurCountSql(context: ReceivablesQueryContext): Prisma.Sql {
  const conditions = receivablesWhere(
    context.filter,
    context.siteIds,
    context.today,
  );
  return Prisma.sql`
    SELECT COUNT(*)::int AS total FROM (${relation(context)}) r
    WHERE ${andSql(conditions)} AND r.currency <> 'EUR'
  `;
}

function bucketSum(today: string, bucket: string): Prisma.Sql {
  return Prisma.sql`COALESCE(SUM(r.outstanding) FILTER (WHERE ${EUR} AND ${bucketSql(today)} = ${bucket}), 0)`;
}

/** Customer aggregate: SQL GROUP BY with keyset on (sum, customer id). EUR only; other currencies counted apart. */
export function customersSql(
  context: ReceivablesQueryContext,
  direction: SortDirection,
  keyset: Prisma.Sql | null,
  take: number,
): Prisma.Sql {
  const conditions = receivablesWhere(
    context.filter,
    context.siteIds,
    context.today,
  );
  const today = context.today;
  const dir = Prisma.raw(direction.toUpperCase());
  return Prisma.sql`
    SELECT * FROM (
      SELECT
        r.customer_id AS id,
        MAX(r.customer_name) AS customer_name,
        MAX(r.customer_type::text) AS customer_type,
        COALESCE(SUM(r.outstanding) FILTER (WHERE ${EUR}), 0) AS open_total,
        COALESCE(SUM(r.outstanding) FILTER (
          WHERE ${EUR} AND r.due_day < ${today}::date), 0) AS overdue_total,
        MIN(r.due_day) FILTER (WHERE ${EUR} AND r.outstanding > 0) AS oldest_due_day,
        (COUNT(*) FILTER (WHERE ${EUR}))::int AS invoice_count,
        (COUNT(*) FILTER (WHERE r.currency <> 'EUR'))::int AS non_eur_invoice_count,
        ${bucketSum(today, 'NOT_DUE')} AS not_due,
        ${bucketSum(today, 'DAYS_1_30')} AS days_1_30,
        ${bucketSum(today, 'DAYS_31_60')} AS days_31_60,
        ${bucketSum(today, 'DAYS_61_90')} AS days_61_90,
        ${bucketSum(today, 'DAYS_91_PLUS')} AS days_91_plus
      FROM (${relation(context)}) r
      WHERE ${andSql(conditions)}
      GROUP BY r.customer_id
    ) a
    ${keyset ? Prisma.sql`WHERE ${keyset}` : Prisma.empty}
    ORDER BY a.open_total ${dir}, a.id ${dir}
    LIMIT ${take}
  `;
}

/**
 * Single executor of the receivables SQL. Every statement is a `Prisma.sql` tagged template that binds
 * `tenant_id` in each tenant-scoped relation (see `invoiceBalanceSql`, `receivablesRelationSql`, `pageSql`).
 */
export function queryRows<T>(
  prisma: PrismaService,
  sql: Prisma.Sql,
): Promise<T[]> {
  // eslint-disable-next-line no-restricted-syntax -- AUT-1075: filters, sorts, keyset paging and GROUP BY over the AUT-1074 balance SQL cannot be expressed with typed Prisma; read-only, tenant_id bound in every predicate.
  return prisma.$queryRaw<T[]>(sql);
}
