import {
  CostBearer,
  DiscountType,
  InvoiceTaxMode,
  Prisma,
} from '@prisma/client';
import { computeStandardInvoiceBilledLineAmounts } from '../invoices/invoice-snapshot-v2.js';
import type {
  RevenueReportAmounts,
  RevenueReportCore,
  RevenueReportSource,
} from './finance-revenue-report.types.js';

const ZERO = new Prisma.Decimal(0);

export type RevenueInvoiceRow = {
  id: string;
  tax_mode: InvoiceTaxMode;
  workshop_order_id: string | null;
  vehicle_sale_id: string | null;
  /** AUT-640: who bears the invoice; absent on rows loaded before the split. */
  cost_bearer?: CostBearer | null;
  global_discount_type: DiscountType | null;
  global_discount_value: Prisma.Decimal | null;
  total_net: Prisma.Decimal;
  total_tax: Prisma.Decimal;
  total_gross: Prisma.Decimal;
  items: Array<{
    id: string;
    revenue_group_id: number | null;
    quantity: Prisma.Decimal;
    unit_price: Prisma.Decimal;
    line_total: Prisma.Decimal | null;
    line_discount_type: DiscountType | null;
    line_discount_value: Prisma.Decimal | null;
    tax_rate: Prisma.Decimal;
  }>;
};

export type RevenueCreditNoteRow = {
  id: string;
  total_net: Prisma.Decimal;
  total_tax: Prisma.Decimal;
  total_gross: Prisma.Decimal;
  snapshot: unknown;
  /** AUT-2954: the "Storno der Gutschrift" in its own month: the same amounts, added back. */
  reversal?: boolean;
  original_invoice: {
    workshop_order_id: string | null;
    vehicle_sale_id: string | null;
    cost_bearer?: CostBearer | null;
    tax_mode: InvoiceTaxMode;
    total_tax: Prisma.Decimal;
  };
  items: Array<{
    snapshot: unknown;
    original_invoice_item: {
      revenue_group_id: number | null;
    };
  }>;
};

function amountsFromParts(
  net: Prisma.Decimal,
  vat: Prisma.Decimal,
  gross: Prisma.Decimal,
): RevenueReportAmounts {
  return { net, vat, gross };
}

function addAmounts(
  left: RevenueReportAmounts,
  right: RevenueReportAmounts,
): RevenueReportAmounts {
  return {
    net: left.net.add(right.net),
    vat: left.vat.add(right.vat),
    gross: left.gross.add(right.gross),
  };
}

function subtractAmounts(
  left: RevenueReportAmounts,
  right: RevenueReportAmounts,
): RevenueReportAmounts {
  return {
    net: left.net.sub(right.net),
    vat: left.vat.sub(right.vat),
    gross: left.gross.sub(right.gross),
  };
}

function emptyAmounts(): RevenueReportAmounts {
  return { net: ZERO, vat: ZERO, gross: ZERO };
}

/** Report label for lines without a revenue group (AUT-2595). */
export const UNGROUPED_REVENUE_GROUP_NAME = 'Ohne Erlösgruppe';

/** Map key of a line's revenue group; lines without one share the `null` bucket. */
type GroupKey = number | null;

export function classifyRevenueSource(input: {
  workshop_order_id: string | null;
  vehicle_sale_id: string | null;
}): RevenueReportSource {
  if (input.workshop_order_id) {
    return 'workshop';
  }
  if (input.vehicle_sale_id) {
    return 'vehicle_sales';
  }
  return 'other';
}

function standardInvoiceLineAmounts(
  billedByLineId: Map<string, RevenueReportAmounts>,
  item: RevenueInvoiceRow['items'][number],
): RevenueReportAmounts {
  return (
    billedByLineId.get(item.id) ?? {
      net: ZERO,
      vat: ZERO,
      gross: ZERO,
    }
  );
}

function standardInvoiceBilledLines(
  invoice: RevenueInvoiceRow,
): Map<string, RevenueReportAmounts> {
  const billed = computeStandardInvoiceBilledLineAmounts(
    invoice.items.map((item) => ({
      id: item.id,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      taxRate: item.tax_rate,
      lineDiscountType: item.line_discount_type,
      lineDiscountValue: item.line_discount_value,
    })),
    invoice.global_discount_type,
    invoice.global_discount_value,
  );
  const amounts = new Map<string, RevenueReportAmounts>();
  for (const [id, line] of billed.entries()) {
    amounts.set(id, amountsFromParts(line.net, line.tax, line.gross));
  }
  return amounts;
}

function readCreditLineAmounts(snapshot: unknown): RevenueReportAmounts | null {
  if (!snapshot || typeof snapshot !== 'object') {
    return null;
  }
  const row = snapshot as {
    net?: unknown;
    tax?: unknown;
    gross?: unknown;
  };
  if (
    typeof row.net !== 'string' ||
    typeof row.tax !== 'string' ||
    typeof row.gross !== 'string'
  ) {
    return null;
  }
  return amountsFromParts(
    new Prisma.Decimal(row.net),
    new Prisma.Decimal(row.tax),
    new Prisma.Decimal(row.gross),
  );
}

function sortedItems<T extends { id: string }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => left.id.localeCompare(right.id));
}

function addToMap<K>(
  map: Map<K, RevenueReportAmounts>,
  key: K,
  delta: RevenueReportAmounts,
): void {
  const current = map.get(key) ?? emptyAmounts();
  map.set(key, addAmounts(current, delta));
}

function subtractFromMap<K>(
  map: Map<K, RevenueReportAmounts>,
  key: K,
  delta: RevenueReportAmounts,
): void {
  const current = map.get(key) ?? emptyAmounts();
  map.set(key, subtractAmounts(current, delta));
}

/**
 * Margin-scheme revenue in the report: `gross` is the amount due after any trade-in
 * allowance (`total_gross`); `vat` is margin VAT (`total_tax`); `net` is gross minus VAT
 * so net + VAT = gross. This matches the no-trade-in chart net (sale price minus margin VAT).
 */
function marginDocumentAmounts(
  invoice: RevenueInvoiceRow,
): RevenueReportAmounts {
  const vat = invoice.total_tax;
  const gross = invoice.total_gross;
  const net = gross.sub(vat);
  return amountsFromParts(net, vat, gross);
}

const MARGIN_TAX_PATTERN = /^\d+\.\d{2}$/;

function readMarginTaxFromCreditSnapshot(
  snapshot: unknown,
): Prisma.Decimal | null {
  if (!snapshot || typeof snapshot !== 'object') {
    return null;
  }
  const margin = (snapshot as { margin?: unknown }).margin;
  if (!margin || typeof margin !== 'object') {
    return null;
  }
  const marginTax = (margin as { margin_tax?: unknown }).margin_tax;
  if (typeof marginTax !== 'string' || !MARGIN_TAX_PATTERN.test(marginTax)) {
    return null;
  }
  return new Prisma.Decimal(marginTax);
}

/**
 * Margin-scheme credits store `total_tax` as zero; margin VAT lives on the snapshot
 * (`margin.margin_tax`), matching invoices where VAT is `total_tax` on the document.
 */
function marginCreditNoteDocumentAmounts(
  creditNote: RevenueCreditNoteRow,
): RevenueReportAmounts {
  const gross = creditNote.total_gross;
  const vat =
    readMarginTaxFromCreditSnapshot(creditNote.snapshot) ??
    creditNote.original_invoice.total_tax;
  const net = gross.sub(vat);
  return amountsFromParts(net, vat, gross);
}

function applyInvoice(
  invoice: RevenueInvoiceRow,
  bySource: Map<RevenueReportSource, RevenueReportAmounts>,
  byGroup: Map<GroupKey, RevenueReportAmounts>,
  byBearer: Map<CostBearer, RevenueReportAmounts>,
): void {
  const source = classifyRevenueSource(invoice);
  const bearer = invoice.cost_bearer ?? CostBearer.CUSTOMER;
  if (invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME) {
    const document = marginDocumentAmounts(invoice);
    addToMap(bySource, source, document);
    addToMap(byBearer, bearer, document);
    const primaryGroup =
      sortedItems(invoice.items)[0]?.revenue_group_id ?? null;
    addToMap(byGroup, primaryGroup, document);
    return;
  }

  const billedByLineId = standardInvoiceBilledLines(invoice);
  let document = emptyAmounts();
  for (const item of sortedItems(invoice.items)) {
    const line = standardInvoiceLineAmounts(billedByLineId, item);
    document = addAmounts(document, line);
    addToMap(byGroup, item.revenue_group_id, line);
  }
  addToMap(bySource, source, document);
  addToMap(byBearer, bearer, document);
}

function applyCreditNote(
  creditNote: RevenueCreditNoteRow,
  bySource: Map<RevenueReportSource, RevenueReportAmounts>,
  byGroup: Map<GroupKey, RevenueReportAmounts>,
  byBearer: Map<CostBearer, RevenueReportAmounts>,
): void {
  const source = classifyRevenueSource(creditNote.original_invoice);
  const bearer = creditNote.original_invoice.cost_bearer ?? CostBearer.CUSTOMER;
  const book = creditNote.reversal ? addToMap : subtractFromMap;

  if (creditNote.original_invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME) {
    const document = marginCreditNoteDocumentAmounts(creditNote);
    book(bySource, source, document);
    book(byBearer, bearer, document);
    const primaryGroup =
      creditNote.items[0]?.original_invoice_item.revenue_group_id ?? null;
    book(byGroup, primaryGroup, document);
    return;
  }

  let document = emptyAmounts();
  for (const item of creditNote.items) {
    const line = readCreditLineAmounts(item.snapshot) ?? emptyAmounts();
    document = addAmounts(document, line);
    book(byGroup, item.original_invoice_item.revenue_group_id, line);
  }
  book(bySource, source, document);
  book(byBearer, bearer, document);
}

function mapToBearerRows(
  byBearer: Map<CostBearer, RevenueReportAmounts>,
): RevenueReportCore['by_cost_bearer'] {
  return Object.values(CostBearer).flatMap((cost_bearer) => {
    const amounts = byBearer.get(cost_bearer);
    return amounts ? [{ cost_bearer, ...amounts }] : [];
  });
}

function mapToSourceRows(
  bySource: Map<RevenueReportSource, RevenueReportAmounts>,
): RevenueReportCore['by_source'] {
  const order: RevenueReportSource[] = ['workshop', 'vehicle_sales', 'other'];
  return order.map((source) => ({
    source,
    ...(bySource.get(source) ?? emptyAmounts()),
  }));
}

function mapToGroupRows(
  byGroup: Map<GroupKey, RevenueReportAmounts>,
  groupNames: ReadonlyMap<number, string>,
): RevenueReportCore['by_revenue_group'] {
  return [...byGroup.entries()]
    .map(([revenue_group_id, amounts]) => ({
      revenue_group_id,
      name:
        revenue_group_id === null
          ? UNGROUPED_REVENUE_GROUP_NAME
          : (groupNames.get(revenue_group_id) ?? UNGROUPED_REVENUE_GROUP_NAME),
      ...amounts,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

function sumTotals(bySource: Map<RevenueReportSource, RevenueReportAmounts>) {
  return [...bySource.values()].reduce(
    (total, row) => addAmounts(total, row),
    emptyAmounts(),
  );
}

/** Pure aggregation for invoices and finalized credit notes in one pass. */
export function aggregateRevenueReport(input: {
  period: RevenueReportCore['period'];
  site_id: string | null;
  invoices: readonly RevenueInvoiceRow[];
  creditNotes: readonly RevenueCreditNoteRow[];
  /** Current group names (id to name): report rows show these, never the line snapshots. */
  groupNames?: ReadonlyMap<number, string>;
}): RevenueReportCore {
  const bySource = new Map<RevenueReportSource, RevenueReportAmounts>();
  const byGroup = new Map<GroupKey, RevenueReportAmounts>();
  const byBearer = new Map<CostBearer, RevenueReportAmounts>();

  for (const invoice of input.invoices) {
    applyInvoice(invoice, bySource, byGroup, byBearer);
  }
  for (const creditNote of input.creditNotes) {
    applyCreditNote(creditNote, bySource, byGroup, byBearer);
  }

  return {
    period: input.period,
    site_id: input.site_id,
    totals: sumTotals(bySource),
    by_source: mapToSourceRows(bySource),
    by_revenue_group: mapToGroupRows(byGroup, input.groupNames ?? new Map()),
    by_cost_bearer: mapToBearerRows(byBearer),
    invoice_count: input.invoices.length,
  };
}
