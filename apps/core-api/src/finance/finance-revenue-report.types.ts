import type { CostBearer, Prisma } from '@prisma/client';

export type RevenueReportSource = 'workshop' | 'vehicle_sales' | 'other';

export type RevenueReportAmounts = {
  net: Prisma.Decimal;
  vat: Prisma.Decimal;
  gross: Prisma.Decimal;
};

export type RevenueReportPeriod = {
  from: string;
  to: string;
  timezone: string;
};

export type RevenueReportDocument = RevenueReportAmounts & {
  id: string;
  kind: 'invoice' | 'credit_note' | 'credit_note_reversal';
  source: RevenueReportSource;
  /** Only with `include_lines`: net per invoice line (null: one amount for the whole document). */
  lines?: Array<{ invoice_item_id: string | null; net: Prisma.Decimal }>;
};

export type RevenueReportCore = {
  period: RevenueReportPeriod;
  site_id: string | null;
  totals: RevenueReportAmounts;
  by_source: Array<RevenueReportAmounts & { source: RevenueReportSource }>;
  /** Grouped by revenue group id (AUT-2595); `name` is the current group name, `revenue_group_id` null = no group. */
  by_revenue_group: Array<
    RevenueReportAmounts & { revenue_group_id: number | null; name: string }
  >;
  /** AUT-640: net/VAT/gross per cost bearer (customer, warranty, goodwill); only bearers with documents. */
  by_cost_bearer: Array<RevenueReportAmounts & { cost_bearer: CostBearer }>;
  invoice_count: number;
  /** Only with `include_documents`. */
  documents?: RevenueReportDocument[];
};

export type RevenueReportResult = RevenueReportCore & {
  previous?: RevenueReportCore;
};
