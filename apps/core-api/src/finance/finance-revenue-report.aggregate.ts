import {
  CostBearer,
  DiscountType,
  InvoiceItemNonRevenue,
  InvoiceTaxMode,
  Prisma,
} from '@prisma/client';
import {
  computeStandardInvoiceBilledLineAmounts,
  downPaymentLineIds,
  halfUpTax,
} from '../invoices/invoice-snapshot-v2.js';
import { frozenNetsOf } from '../invoices/invoice-snapshot-v3.js';
import type {
  RevenueReportAmounts,
  RevenueReportCore,
  RevenueReportDocument,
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
  /**
   * AUT-3338: names the down payment lines, which the invoice discount leaves alone.
   * AUT-4537: holds the nets of a collective invoice.
   */
  snapshot?: unknown;
  items: Array<{
    id: string;
    revenue_group_id: number | null;
    quantity: Prisma.Decimal;
    unit_price: Prisma.Decimal;
    line_total: Prisma.Decimal | null;
    line_discount_type: DiscountType | null;
    line_discount_value: Prisma.Decimal | null;
    core_value_net?: Prisma.Decimal | null;
    tax_rate: Prisma.Decimal;
    /** AUT-4550: set on money that is not revenue; the report leaves the line out. */
    non_revenue?: InvoiceItemNonRevenue | null;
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
      id?: string;
      revenue_group_id: number | null;
      non_revenue?: InvoiceItemNonRevenue | null;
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

/** AUT-4537: the nets of a collective invoice were frozen at the handover. */
function frozenBilledLines(
  invoice: RevenueInvoiceRow,
  nets: ReadonlyMap<string, Prisma.Decimal>,
): Map<string, RevenueReportAmounts> {
  return new Map(
    invoice.items.map((item) => {
      const net = nets.get(item.id) ?? ZERO;
      const vat = halfUpTax(net, item.tax_rate);
      return [item.id, amountsFromParts(net, vat, net.add(vat))];
    }),
  );
}

function standardInvoiceBilledLines(
  invoice: RevenueInvoiceRow,
): Map<string, RevenueReportAmounts> {
  const frozen = frozenNetsOf(invoice.snapshot);
  if (frozen) return frozenBilledLines(invoice, frozen);
  const deductions = downPaymentLineIds(invoice.snapshot);
  const billed = computeStandardInvoiceBilledLineAmounts(
    invoice.items.map((item) => ({
      discountExempt: deductions.has(item.id),
      id: item.id,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      taxRate: item.tax_rate,
      lineDiscountType: item.line_discount_type,
      lineDiscountValue: item.line_discount_value,
      coreValueNet: item.core_value_net,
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

/**
 * Invoices issued before AUT-3583, and their credit notes, billed the trade-in as a negative line:
 * it is part of the payment, not less revenue. Returns what those lines took off.
 */
function tradeInTakenOff(
  lineGrosses: Array<Prisma.Decimal | null | undefined>,
): Prisma.Decimal {
  return lineGrosses.reduce<Prisma.Decimal>(
    (sum, gross) => (gross?.isNegative() ? sum.sub(gross) : sum),
    ZERO,
  );
}

/**
 * Margin-scheme revenue in the report: `gross` is the full sale price, `vat` the margin VAT
 * (`total_tax`) and `net` their difference, the same figure as the margin report.
 */
function marginDocumentAmounts(
  invoice: RevenueInvoiceRow,
): RevenueReportAmounts {
  const vat = invoice.total_tax;
  const gross = invoice.total_gross.add(
    tradeInTakenOff(invoice.items.map((item) => item.line_total)),
  );
  return amountsFromParts(gross.sub(vat), vat, gross);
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
  const gross = creditNote.total_gross.add(
    tradeInTakenOff(
      creditNote.items.map(
        (item) => readCreditLineAmounts(item.snapshot)?.gross,
      ),
    ),
  );
  const vat =
    readMarginTaxFromCreditSnapshot(creditNote.snapshot) ??
    creditNote.original_invoice.total_tax;
  const net = gross.sub(vat);
  return amountsFromParts(net, vat, gross);
}

/** What one document adds to the report, split by revenue group. Credit notes are not negated here. */
type GroupedAmounts = {
  groupId: GroupKey;
  amounts: RevenueReportAmounts;
  /** Invoice line behind the amounts; absent for one-amount (margin scheme) documents. */
  invoiceItemId?: string;
};

function invoiceGroupedAmounts(invoice: RevenueInvoiceRow): GroupedAmounts[] {
  if (invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME) {
    const primaryGroup =
      sortedItems(invoice.items)[0]?.revenue_group_id ?? null;
    return [{ groupId: primaryGroup, amounts: marginDocumentAmounts(invoice) }];
  }
  const billedByLineId = standardInvoiceBilledLines(invoice);
  return sortedItems(invoice.items.filter((item) => !item.non_revenue)).map(
    (item) => ({
      groupId: item.revenue_group_id,
      invoiceItemId: item.id,
      amounts: standardInvoiceLineAmounts(billedByLineId, item),
    }),
  );
}

function creditNoteGroupedAmounts(
  creditNote: RevenueCreditNoteRow,
): GroupedAmounts[] {
  if (creditNote.original_invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME) {
    const primaryGroup =
      creditNote.items[0]?.original_invoice_item.revenue_group_id ?? null;
    return [
      {
        groupId: primaryGroup,
        amounts: marginCreditNoteDocumentAmounts(creditNote),
      },
    ];
  }
  const revenueItems = creditNote.items.filter(
    (item) => !item.original_invoice_item.non_revenue,
  );
  return revenueItems.map((item) => ({
    groupId: item.original_invoice_item.revenue_group_id,
    invoiceItemId: item.original_invoice_item.id,
    amounts: readCreditLineAmounts(item.snapshot) ?? emptyAmounts(),
  }));
}

function negated(amounts: RevenueReportAmounts): RevenueReportAmounts {
  return subtractAmounts(emptyAmounts(), amounts);
}

function documentTotal(lines: GroupedAmounts[]): RevenueReportAmounts {
  return lines.reduce(
    (total, line) => addAmounts(total, line.amounts),
    emptyAmounts(),
  );
}

type ReportBuckets = {
  bySource: Map<RevenueReportSource, RevenueReportAmounts>;
  byGroup: Map<GroupKey, RevenueReportAmounts>;
  byBearer: Map<CostBearer, RevenueReportAmounts>;
};

/** Books one signed document into the buckets and returns its entry for the document list. */
function applyDocument(
  buckets: ReportBuckets,
  document: Pick<RevenueReportDocument, 'id' | 'kind'>,
  origin: RevenueCreditNoteRow['original_invoice'] | RevenueInvoiceRow,
  lines: GroupedAmounts[],
  includeLines: boolean | undefined,
): RevenueReportDocument {
  const source = classifyRevenueSource(origin);
  const amounts = documentTotal(lines);
  for (const line of lines) {
    addToMap(buckets.byGroup, line.groupId, line.amounts);
  }
  addToMap(buckets.bySource, source, amounts);
  addToMap(
    buckets.byBearer,
    origin.cost_bearer ?? CostBearer.CUSTOMER,
    amounts,
  );
  return {
    ...document,
    source,
    ...amounts,
    ...(includeLines
      ? {
          lines: lines.map((line) => ({
            invoice_item_id: line.invoiceItemId ?? null,
            net: line.amounts.net,
          })),
        }
      : {}),
  };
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
  /** Adds one signed entry per document (credit notes negative); their sum equals `totals`. */
  includeDocuments?: boolean;
  /** With `includeDocuments`: also the net per invoice line of every document. */
  includeLines?: boolean;
}): RevenueReportCore {
  const buckets: ReportBuckets = {
    bySource: new Map(),
    byGroup: new Map(),
    byBearer: new Map(),
  };
  const { bySource, byGroup, byBearer } = buckets;

  const invoiceDocuments = input.invoices.map((invoice) =>
    applyDocument(
      buckets,
      { id: invoice.id, kind: 'invoice' },
      invoice,
      invoiceGroupedAmounts(invoice),
      input.includeLines,
    ),
  );
  const creditDocuments = input.creditNotes.map((creditNote) =>
    applyDocument(
      buckets,
      {
        id: creditNote.id,
        kind: creditNote.reversal ? 'credit_note_reversal' : 'credit_note',
      },
      creditNote.original_invoice,
      creditNoteGroupedAmounts(creditNote).map((line) => ({
        ...line,
        // A reversal adds back what the credit note took.
        amounts: creditNote.reversal ? line.amounts : negated(line.amounts),
      })),
      input.includeLines,
    ),
  );

  return {
    period: input.period,
    site_id: input.site_id,
    totals: sumTotals(bySource),
    by_source: mapToSourceRows(bySource),
    by_revenue_group: mapToGroupRows(byGroup, input.groupNames ?? new Map()),
    by_cost_bearer: mapToBearerRows(byBearer),
    invoice_count: input.invoices.length,
    ...(input.includeDocuments
      ? { documents: [...invoiceDocuments, ...creditDocuments] }
      : {}),
  };
}
