import { Prisma } from '@prisma/client';
import {
  bucketDueDayRange,
  type ReceivableBucket,
} from './receivables-bucket.js';

export type ReceivablesFilter = {
  legalEntityId?: string;
  siteId?: string;
  customerId?: string;
  bucket?: ReceivableBucket;
  overdueOnly?: boolean;
  minOutstanding?: string;
  dueFrom?: string;
  dueTo?: string;
  customerType?: 'PRIVATE' | 'COMPANY';
};

/** Normalized filter input bound into the cursor (same filters, same cursor). */
export function receivablesFilterHashInput(
  filter: ReceivablesFilter,
  siteIds: readonly string[],
): Record<string, unknown> {
  return { ...filter, accessibleSites: [...siteIds].sort() };
}

/**
 * Relation of open items: the shared AUT-1074 balance SQL joined to the invoice header.
 * `due_day` is the Vienna calendar day of `due_date`; every filter and sort works on it in SQL.
 */
export function receivablesRelationSql(
  tenantId: string,
  balanceSql: Prisma.Sql,
): Prisma.Sql {
  return Prisma.sql`
    SELECT
      i.id,
      i.invoice_number,
      i.status,
      i.date_day,
      i.due_date,
      ((i.due_date AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Vienna')::date AS due_day,
      COALESCE(i.currency, 'EUR') AS currency,
      i.customer_id,
      i.legal_entity_id,
      i.site_id,
      c.type AS customer_type,
      COALESCE(NULLIF(BTRIM(c.company_name), ''), BTRIM(c.first_name || ' ' || c.last_name)) AS customer_name,
      b.gross,
      b.credited,
      b.paid,
      b.pending,
      b.outstanding,
      b.signed_balance
    FROM (${balanceSql}) b
    JOIN invoices i ON i.id = b.invoice_id AND i.tenant_id = ${tenantId}
    JOIN customers c ON c.id = i.customer_id AND c.tenant_id = ${tenantId}
  `;
}

/**
 * WHERE conditions on the relation alias `r`.
 * Open items: ISSUED, FINALIZED (decision 6) and PAID only as hint when the balance is not zero.
 */
export function receivablesWhere(
  filter: ReceivablesFilter,
  siteIds: readonly string[],
  today: string,
): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`r.status IN ('ISSUED'::"InvoiceStatus", 'FINALIZED'::"InvoiceStatus", 'PAID'::"InvoiceStatus")`,
    Prisma.sql`r.signed_balance <> 0`,
    Prisma.sql`r.site_id = ANY(${[...siteIds]}::text[])`,
  ];
  if (filter.legalEntityId) {
    conditions.push(Prisma.sql`r.legal_entity_id = ${filter.legalEntityId}`);
  }
  if (filter.siteId) {
    conditions.push(Prisma.sql`r.site_id = ${filter.siteId}`);
  }
  if (filter.customerId) {
    conditions.push(Prisma.sql`r.customer_id = ${filter.customerId}`);
  }
  if (filter.customerType) {
    conditions.push(
      Prisma.sql`r.customer_type = ${filter.customerType}::"CustomerType"`,
    );
  }
  if (filter.overdueOnly) {
    conditions.push(
      Prisma.sql`r.due_day < ${today}::date`,
      Prisma.sql`r.outstanding > 0`,
    );
  }
  if (filter.bucket) {
    const { from, to } = bucketDueDayRange(filter.bucket, today);
    if (from) conditions.push(Prisma.sql`r.due_day >= ${from}::date`);
    if (to) conditions.push(Prisma.sql`r.due_day <= ${to}::date`);
  }
  if (filter.minOutstanding) {
    conditions.push(
      Prisma.sql`r.outstanding >= ${filter.minOutstanding}::numeric`,
    );
  }
  if (filter.dueFrom) {
    conditions.push(Prisma.sql`r.due_day >= ${filter.dueFrom}::date`);
  }
  if (filter.dueTo) {
    conditions.push(Prisma.sql`r.due_day <= ${filter.dueTo}::date`);
  }
  return conditions;
}

export function andSql(conditions: readonly Prisma.Sql[]): Prisma.Sql {
  return Prisma.join(conditions, ' AND ');
}
