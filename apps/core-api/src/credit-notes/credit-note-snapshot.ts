import {
  InvoiceLineKind,
  InvoiceTaxMode,
  Prisma,
  type InvoiceItemNonRevenue,
} from '@prisma/client';
import { DEPOSIT_LINE_KINDS } from '../invoices/core-lines.js';
import type {
  InvoiceSnapshotV2,
  InvoiceSnapshotV2Item,
} from '../invoices/invoice-snapshot-v2.js';
import {
  halfUpTax,
  INVOICE_SNAPSHOT_COUNTRY_PROFILE_VERSION,
  INVOICE_SNAPSHOT_SCHEMA_VERSION,
  INVOICE_SNAPSHOT_TEMPLATE_VERSION,
  type InvoiceSnapshotV2Margin,
  type InvoiceSnapshotV2TaxBucket,
} from '../invoices/invoice-snapshot-v2.js';
import {
  isInvoiceSnapshotV3,
  type InvoiceSnapshotV3Delivery,
  type IssuedInvoiceSnapshot,
} from '../invoices/invoice-snapshot-v3.js';
import {
  pickDocumentReferences,
  pickLineReferences,
} from '../invoices/invoice-document-references.helpers.js';
import type { OriginalLineSnapshot } from './credit-note-allocation.js';
import {
  buildDocumentSnapshotLocaleFields,
  readDocumentSnapshotLocaleFields,
} from '../common/i18n/document-snapshot-locale.js';
import { resolveDocumentLanguage } from '../common/i18n/locale-resolution.js';
import {
  calendarDateInTimeZone,
  DEFAULT_INVOICE_TIME_ZONE,
} from '../sales/helpers/invoice-number.helpers.js';

/** AUT-644: a correction that only gives back deposits. Never "Gutschrift". */
export const ALTTEIL_RETURN_TITLE = 'Rechnungskorrektur – Altteilrückgabe';

export type CreditNoteSnapshotV2 = Omit<
  InvoiceSnapshotV2,
  'document_kind' | 'items'
> & {
  document_kind: 'CREDIT_NOTE';
  items: (InvoiceSnapshotV2Item & { delivery_id?: string })[];
  /** AUT-4542: only a structured credit note on a collective invoice: the deliveries it credits. */
  deliveries?: InvoiceSnapshotV3Delivery[];
  credit_title:
    'Stornorechnung' | 'Rechnungskorrektur' | typeof ALTTEIL_RETURN_TITLE;
  original_document: {
    id: string;
    number: string;
    date: string;
    reason: string;
    snapshot_version: number;
  };
};

export type CreditNoteLineSnapshot = {
  original_item_id: string;
  description: string;
  quantity: string;
  unit_price: string;
  line_discount_type: string | null;
  line_discount_value: string | null;
  net: string;
  tax: string;
  gross: string;
  tax_rate: string;
  revenue_group_name: string | null;
  accounting_allocation: unknown;
  /** AUT-644: CORE_REFUND for a credited deposit; else the kind of the original line. */
  line_kind?: InvoiceLineKind;
  core_value_net?: string;
  unit?: string;
  part_number?: string;
  /** Set on amount-only credit lines (price reduction); absent on quantity credits. */
  credit_amount_net?: string;
  /** AUT-4550: the credited line is money that is not revenue. */
  non_revenue?: InvoiceItemNonRevenue;
};

const AMOUNT_CREDIT_LABEL = { de: 'Preisnachlass', en: 'Price reduction' };

/** Caps `value` at `limit` in the direction of the limit's sign (negative limits cap from below). */
function capTowardZero(
  value: Prisma.Decimal,
  limit: Prisma.Decimal,
): Prisma.Decimal {
  return limit.lt(0)
    ? Prisma.Decimal.max(value, limit)
    : Prisma.Decimal.min(value, limit);
}

const moneyString = (value: Prisma.Decimal): string => value.toFixed(2);
const quantityString = (value: Prisma.Decimal): string => value.toFixed(3);

/**
 * Sign of a line's money and of its quantity; a negative line (discount, trade-in, deposit return) carries -1.
 * A line without net, like the deducted VAT on an old part (AUT-4724), has its sign in the gross.
 */
export function originalLineSigns(item: {
  net: string;
  gross: string;
  quantity: string;
}): {
  money: 1 | -1;
  quantity: 1 | -1;
} {
  const net = new Prisma.Decimal(item.net);
  const money = net.isZero() ? new Prisma.Decimal(item.gross) : net;
  return {
    money: money.lt(0) ? -1 : 1,
    quantity: new Prisma.Decimal(item.quantity).lt(0) ? -1 : 1,
  };
}

/** Credit line amounts (magnitudes) with the sign of the original line applied, so a negative line is reversed as negative. */
export function applyOriginalLineSigns(
  item: { net: string; gross: string; quantity: string },
  amounts: {
    quantity: Prisma.Decimal;
    net: Prisma.Decimal;
    tax: Prisma.Decimal;
    gross: Prisma.Decimal;
  },
) {
  const signs = originalLineSigns(item);
  return {
    quantity: amounts.quantity.mul(signs.quantity),
    net: amounts.net.mul(signs.money),
    tax: amounts.tax.mul(signs.money),
    gross: amounts.gross.mul(signs.money),
  };
}

/**
 * Original lines as magnitudes: the credit engine allocates quantities and amounts on absolute values and
 * re-applies the line sign when the credit line snapshot is built, so negative lines reverse like positive ones.
 */
export function extractOriginalLineSnapshots(
  snapshot: IssuedInvoiceSnapshot,
): OriginalLineSnapshot[] {
  return snapshot.items.map((item) => ({
    id: item.id,
    quantity: new Prisma.Decimal(item.quantity).abs(),
    net: new Prisma.Decimal(item.net).abs(),
    tax: new Prisma.Decimal(item.tax).abs(),
    gross: new Prisma.Decimal(item.gross).abs(),
  }));
}

type CreditTaxLine = Pick<
  CreditNoteLineSnapshot,
  'tax_rate' | 'net' | 'tax' | 'gross' | 'line_kind'
>;

/** AUT-644: VAT of credited Altteil lines per rate; it is not VAT on the net. */
function altteilTaxByRate(
  lines: readonly CreditTaxLine[],
): Map<string, Prisma.Decimal> {
  const byRate = new Map<string, Prisma.Decimal>();
  for (const line of lines) {
    if (line.line_kind !== InvoiceLineKind.ALTTEIL_VAT) continue;
    const rate = moneyString(new Prisma.Decimal(line.tax_rate));
    byRate.set(rate, (byRate.get(rate) ?? new Prisma.Decimal(0)).add(line.tax));
  }
  return byRate;
}

/** A bucket's VAT on its net, without the Altteil VAT it also holds. */
const regularBucketTax = (bucket: InvoiceSnapshotV2TaxBucket) =>
  new Prisma.Decimal(bucket.tax).sub(bucket.core_tax ?? 0);

type CreditTaxSummary = {
  totalNet: Prisma.Decimal;
  totalTax: Prisma.Decimal;
  totalGross: Prisma.Decimal;
  taxBreakdown: InvoiceSnapshotV2TaxBucket[];
};

function sumLegacyCreditLines(
  lineSnapshots: readonly CreditTaxLine[],
): CreditTaxSummary {
  const taxBuckets = new Map<string, InvoiceSnapshotV2TaxBucket>();
  for (const line of lineSnapshots) {
    const existing = taxBuckets.get(line.tax_rate) ?? {
      rate: line.tax_rate,
      net: '0.00',
      tax: '0.00',
      gross: '0.00',
    };
    taxBuckets.set(line.tax_rate, {
      rate: line.tax_rate,
      net: moneyString(
        new Prisma.Decimal(existing.net).add(new Prisma.Decimal(line.net)),
      ),
      tax: moneyString(
        new Prisma.Decimal(existing.tax).add(new Prisma.Decimal(line.tax)),
      ),
      gross: moneyString(
        new Prisma.Decimal(existing.gross).add(new Prisma.Decimal(line.gross)),
      ),
    });
  }
  const taxBreakdown = [...taxBuckets.values()];
  const totalNet = lineSnapshots.reduce(
    (sum, line) => sum.add(new Prisma.Decimal(line.net)),
    new Prisma.Decimal(0),
  );
  const totalTax = lineSnapshots.reduce(
    (sum, line) => sum.add(new Prisma.Decimal(line.tax)),
    new Prisma.Decimal(0),
  );
  const totalGross = lineSnapshots.reduce(
    (sum, line) => sum.add(new Prisma.Decimal(line.gross)),
    new Prisma.Decimal(0),
  );
  return { totalNet, totalTax, totalGross, taxBreakdown };
}

export function computeCreditNoteTaxSummary(input: {
  originalSnapshot: IssuedInvoiceSnapshot;
  lineSnapshots: readonly CreditTaxLine[];
  isFullCredit: boolean;
  priorCreditTaxBuckets?: readonly InvoiceSnapshotV2TaxBucket[];
}): CreditTaxSummary {
  if (isMarginSchemeSnapshot(input.originalSnapshot)) {
    const totalNet = input.lineSnapshots.reduce(
      (sum, line) => sum.add(new Prisma.Decimal(line.net)),
      new Prisma.Decimal(0),
    );
    const totalGross = input.lineSnapshots.reduce(
      (sum, line) => sum.add(new Prisma.Decimal(line.gross)),
      new Prisma.Decimal(0),
    );
    return {
      totalNet,
      totalTax: new Prisma.Decimal(0),
      totalGross,
      taxBreakdown: [],
    };
  }

  if (input.lineSnapshots.length === 0) {
    return {
      totalNet: new Prisma.Decimal(0),
      totalTax: new Prisma.Decimal(0),
      totalGross: new Prisma.Decimal(0),
      taxBreakdown: [],
    };
  }

  if (input.originalSnapshot.vat_calculation !== 'PER_RATE') {
    return sumLegacyCreditLines(input.lineSnapshots);
  }

  const priorTaxByRate = new Map<string, Prisma.Decimal>();
  const priorNetByRate = new Map<string, Prisma.Decimal>();
  for (const bucket of input.priorCreditTaxBuckets ?? []) {
    const rate = moneyString(new Prisma.Decimal(bucket.rate));
    priorTaxByRate.set(
      rate,
      (priorTaxByRate.get(rate) ?? new Prisma.Decimal(0)).add(
        regularBucketTax(bucket),
      ),
    );
    priorNetByRate.set(
      rate,
      (priorNetByRate.get(rate) ?? new Prisma.Decimal(0)).add(
        new Prisma.Decimal(bucket.net),
      ),
    );
  }

  const originalNetByRate = new Map<string, Prisma.Decimal>();
  const remainingTaxByRate = new Map<string, Prisma.Decimal>();
  for (const bucket of input.originalSnapshot.tax_breakdown) {
    const rate = moneyString(new Prisma.Decimal(bucket.rate));
    originalNetByRate.set(rate, new Prisma.Decimal(bucket.net));
    const bucketTax = regularBucketTax(bucket);
    const remaining = bucketTax.sub(
      priorTaxByRate.get(rate) ?? new Prisma.Decimal(0),
    );
    // A bucket made only of negative lines has negative tax; the remainder never flips its sign.
    remainingTaxByRate.set(
      rate,
      bucketTax.lt(0)
        ? Prisma.Decimal.min(remaining, new Prisma.Decimal(0))
        : Prisma.Decimal.max(remaining, new Prisma.Decimal(0)),
    );
  }

  const netByRate = new Map<string, Prisma.Decimal>();
  for (const line of input.lineSnapshots) {
    const rate = moneyString(new Prisma.Decimal(line.tax_rate));
    netByRate.set(
      rate,
      (netByRate.get(rate) ?? new Prisma.Decimal(0)).add(
        new Prisma.Decimal(line.net),
      ),
    );
  }

  const altteilTax = altteilTaxByRate(input.lineSnapshots);
  const taxBreakdown: InvoiceSnapshotV2TaxBucket[] = [...netByRate.entries()]
    .sort(([left], [right]) =>
      new Prisma.Decimal(left).comparedTo(new Prisma.Decimal(right)),
    )
    .map(([rate, net]) => {
      const remainingTax = remainingTaxByRate.get(rate);
      const originalNet = originalNetByRate.get(rate);
      const priorNet = priorNetByRate.get(rate) ?? new Prisma.Decimal(0);
      const isRateFullyCredited =
        originalNet !== undefined && net.add(priorNet).eq(originalNet);
      const tax =
        (input.isFullCredit || isRateFullyCredited) &&
        remainingTax !== undefined
          ? remainingTax
          : remainingTax !== undefined
            ? capTowardZero(
                halfUpTax(net, new Prisma.Decimal(rate)),
                remainingTax,
              )
            : halfUpTax(net, new Prisma.Decimal(rate));
      const coreTax = altteilTax.get(rate);
      const total = tax.add(coreTax ?? 0);
      return {
        rate,
        net: moneyString(net),
        tax: moneyString(total),
        gross: moneyString(net.add(total)),
        ...(coreTax ? { core_tax: moneyString(coreTax) } : {}),
      };
    });

  const totalNet = taxBreakdown.reduce(
    (sum, bucket) => sum.add(new Prisma.Decimal(bucket.net)),
    new Prisma.Decimal(0),
  );
  const totalTax = taxBreakdown.reduce(
    (sum, bucket) => sum.add(new Prisma.Decimal(bucket.tax)),
    new Prisma.Decimal(0),
  );
  return {
    totalNet,
    totalTax,
    totalGross: totalNet
      .add(totalTax)
      .add(
        input.isFullCredit ? (input.originalSnapshot.rounding_amount ?? 0) : 0,
      ),
    taxBreakdown,
  };
}

function creditTitle(input: {
  isFullCredit: boolean;
  lineSnapshots: readonly CreditNoteLineSnapshot[];
}): CreditNoteSnapshotV2['credit_title'] {
  const onlyRefunds =
    input.lineSnapshots.length > 0 &&
    input.lineSnapshots.every(
      (line) => line.line_kind === InvoiceLineKind.CORE_REFUND,
    );
  if (onlyRefunds) return ALTTEIL_RETURN_TITLE;
  return input.isFullCredit ? 'Stornorechnung' : 'Rechnungskorrektur';
}

/** AUT-644: a credited deposit is a CORE_REFUND, booked to the refund account frozen with the invoice. */
function creditedCoreFields(item: InvoiceSnapshotV2['items'][number]) {
  const refund =
    item.line_kind !== undefined && DEPOSIT_LINE_KINDS.has(item.line_kind);
  return {
    accounting_allocation:
      (refund ? item.refund_allocation : undefined) ??
      item.accounting_allocation,
    ...(item.line_kind
      ? {
          line_kind: refund ? InvoiceLineKind.CORE_REFUND : item.line_kind,
        }
      : {}),
    ...(item.core_value_net ? { core_value_net: item.core_value_net } : {}),
  };
}

/** AUT-644: a partial credit of an Altteil VAT line carries the matching share of the old part's value. */
function creditedCoreValue(
  original: IssuedInvoiceSnapshot,
  line: CreditNoteLineSnapshot,
) {
  if (!line.core_value_net) return {};
  const source = original.items.find(
    (item) => item.id === line.original_item_id,
  );
  const sourceTax = new Prisma.Decimal(source?.tax ?? 0);
  const share = sourceTax.isZero()
    ? new Prisma.Decimal(1)
    : new Prisma.Decimal(line.tax).div(sourceTax).abs();
  return {
    core_value_net: moneyString(
      new Prisma.Decimal(line.core_value_net).mul(share),
    ),
  };
}

/**
 * AUT-4910: a collective invoice holds the customer's order numbers per delivery note, so a credit note on it names
 * those of the delivery notes it credits.
 */
function creditedOrderNumbers(
  original: IssuedInvoiceSnapshot,
  lines: readonly CreditNoteLineSnapshot[],
): { customer_order_number?: string } {
  if (!isInvoiceSnapshotV3(original)) return {};
  const credited = new Set(lines.map((line) => line.original_item_id));
  const deliveryIds = new Set(
    original.items
      .filter((item) => credited.has(item.id))
      .map((item) => item.delivery_id),
  );
  const numbers = new Set(
    original.deliveries.flatMap((delivery) =>
      deliveryIds.has(delivery.id) && delivery.customer_order_number
        ? [delivery.customer_order_number]
        : [],
    ),
  );
  return numbers.size > 0
    ? { customer_order_number: [...numbers].join(', ') }
    : {};
}

export function buildCreditNoteSnapshot(input: {
  originalSnapshot: IssuedInvoiceSnapshot;
  originalInvoiceId: string;
  originalInvoiceNumber: string;
  originalInvoiceDate: Date;
  reason: string;
  creditDate: Date;
  isFullCredit: boolean;
  lineSnapshots: CreditNoteLineSnapshot[];
  committedAt: Date;
  timeZone?: string;
  priorCreditTaxBuckets?: readonly InvoiceSnapshotV2TaxBucket[];
  /** Margin facts of this note; defaults to the original's (full credit). */
  margin?: InvoiceSnapshotV2Margin | null;
}): CreditNoteSnapshotV2 {
  const timeZone = input.timeZone ?? DEFAULT_INVOICE_TIME_ZONE;
  const { totalNet, totalTax, totalGross, taxBreakdown } =
    computeCreditNoteTaxSummary({
      originalSnapshot: input.originalSnapshot,
      lineSnapshots: input.lineSnapshots,
      isFullCredit: input.isFullCredit,
      priorCreditTaxBuckets: input.priorCreditTaxBuckets,
    });

  const seller = input.originalSnapshot.seller;
  const margin = input.margin ?? input.originalSnapshot.margin;
  const inheritedLocale =
    readDocumentSnapshotLocaleFields(input.originalSnapshot) ??
    buildDocumentSnapshotLocaleFields(
      resolveDocumentLanguage(input.originalSnapshot),
    );

  return {
    ...inheritedLocale,
    schema_version: INVOICE_SNAPSHOT_SCHEMA_VERSION,
    document_kind: 'CREDIT_NOTE',
    credit_title: creditTitle(input),
    template_version: INVOICE_SNAPSHOT_TEMPLATE_VERSION,
    country_profile_version: INVOICE_SNAPSHOT_COUNTRY_PROFILE_VERSION,
    site_id: input.originalSnapshot.site_id,
    legal_entity_id: input.originalSnapshot.legal_entity_id,
    currency: 'EUR',
    seller,
    customer: input.originalSnapshot.customer,
    vehicle: input.originalSnapshot.vehicle,
    ...pickDocumentReferences(input.originalSnapshot),
    ...creditedOrderNumbers(input.originalSnapshot, input.lineSnapshots),
    date: calendarDateInTimeZone(input.creditDate, timeZone),
    due_date: calendarDateInTimeZone(input.creditDate, timeZone),
    supply_date_from: input.originalSnapshot.supply_date_from,
    supply_date_to: input.originalSnapshot.supply_date_to,
    payment_terms: input.originalSnapshot.payment_terms,
    items: input.lineSnapshots.map((line) => ({
      id: line.original_item_id,
      description: line.description,
      quantity: line.quantity,
      unit_price: line.unit_price,
      tax_rate: line.tax_rate,
      line_discount_type: line.line_discount_type,
      line_discount_value: line.line_discount_value,
      net: line.net,
      tax: line.tax,
      gross: line.gross,
      revenue_group_name: line.revenue_group_name,
      accounting_allocation: line.accounting_allocation as never,
      ...(line.non_revenue ? { non_revenue: line.non_revenue } : {}),
      ...(line.line_kind ? { line_kind: line.line_kind } : {}),
      ...creditedCoreValue(input.originalSnapshot, line),
      ...pickLineReferences(line),
    })),
    // Margin-scheme documents carry no VAT buckets, mirroring the original snapshot (ADR-0023).
    tax_breakdown: taxBreakdown,
    ...(input.isFullCredit && input.originalSnapshot.rounding_amount
      ? { rounding_amount: input.originalSnapshot.rounding_amount }
      : {}),
    ...(margin ? { margin } : {}),
    ...(input.originalSnapshot.tax_case
      ? { tax_case: input.originalSnapshot.tax_case }
      : {}),
    total_net: moneyString(totalNet),
    total_tax: moneyString(totalTax),
    total_gross: moneyString(totalGross),
    notes: null,
    tax_mode: input.originalSnapshot.tax_mode,
    snapshot_created_at: input.committedAt.toISOString(),
    original_document: {
      id: input.originalInvoiceId,
      number: input.originalInvoiceNumber,
      date: input.originalSnapshot.date,
      reason: input.reason,
      snapshot_version: input.originalSnapshot.schema_version,
    },
  };
}

export function buildCreditNoteLineSnapshot(input: {
  originalItemId: string;
  originalSnapshotItem: InvoiceSnapshotV2['items'][number];
  quantity: Prisma.Decimal;
  net: Prisma.Decimal;
  tax: Prisma.Decimal;
  gross: Prisma.Decimal;
  /** Amount-only credit: the document line reads "<label>: <description>", 1 x net amount. */
  isAmountCredit?: boolean;
  language?: 'de' | 'en';
}): CreditNoteLineSnapshot {
  const { non_revenue } = input.originalSnapshotItem;
  const marker = non_revenue ? { non_revenue } : {};
  if (input.isAmountCredit) {
    const label = AMOUNT_CREDIT_LABEL[input.language ?? 'de'];
    return {
      original_item_id: input.originalItemId,
      description: `${label}: ${input.originalSnapshotItem.description}`,
      quantity: quantityString(new Prisma.Decimal(1)),
      unit_price: moneyString(input.net),
      line_discount_type: null,
      line_discount_value: null,
      net: moneyString(input.net),
      tax: moneyString(input.tax),
      gross: moneyString(input.gross),
      tax_rate: input.originalSnapshotItem.tax_rate,
      revenue_group_name: input.originalSnapshotItem.revenue_group_name,
      ...creditedCoreFields(input.originalSnapshotItem),
      ...pickLineReferences({
        part_number: input.originalSnapshotItem.part_number,
      }),
      credit_amount_net: moneyString(input.net),
      ...marker,
    };
  }
  return {
    ...marker,
    original_item_id: input.originalItemId,
    description: input.originalSnapshotItem.description,
    quantity: quantityString(input.quantity),
    unit_price: input.originalSnapshotItem.unit_price,
    line_discount_type: input.originalSnapshotItem.line_discount_type,
    line_discount_value: input.originalSnapshotItem.line_discount_value,
    net: moneyString(input.net),
    tax: moneyString(input.tax),
    gross: moneyString(input.gross),
    tax_rate: input.originalSnapshotItem.tax_rate,
    revenue_group_name: input.originalSnapshotItem.revenue_group_name,
    ...creditedCoreFields(input.originalSnapshotItem),
    ...pickLineReferences(input.originalSnapshotItem),
  };
}

/** AUT-4550: what a note takes back of money that is not revenue, frozen on the note when issued. */
export function creditNonRevenueTotal(
  lines: readonly CreditNoteLineSnapshot[],
): Prisma.Decimal {
  return lines.reduce(
    (sum, line) => (line.non_revenue ? sum.add(line.net) : sum),
    new Prisma.Decimal(0),
  );
}

export function isMarginSchemeSnapshot(
  snapshot: IssuedInvoiceSnapshot,
): boolean {
  return snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME;
}
