import { CostBearer, DiscountType, Prisma } from '@prisma/client';
import type { BillingInvoice } from './invoice-billing-rounds.helpers.js';
import {
  billedInvoiceLines,
  calculateInvoiceTotals,
  type InvoiceTotals,
  type TakenOverColumns,
  type TotalledDraftLine,
} from './invoice-creation.helpers.js';
import {
  presentDiscountTakeover,
  type DiscountTakeover,
} from './invoice-discount-takeover.js';
import { lineNetBeforeGlobalDiscount } from './invoice-snapshot-v2.js';

type StoredDiscount = {
  global_discount_type?: DiscountType | null;
  global_discount_value?: Prisma.Decimal | null;
  global_discount_target_gross?: Prisma.Decimal | null;
};

type OrderInvoice = BillingInvoice &
  StoredDiscount & {
    invoice_number?: string | null;
    notes?: string | null;
  };

type CreditedInvoice = OrderInvoice & { fully_credited_at: Date };

type BearerGroup = {
  costBearer: CostBearer;
  lines: ReadonlyArray<{ id?: string }>;
};

type TakeOverParams = {
  order: { invoices?: OrderInvoice[] | null };
  bearer: CostBearer;
  lines: TotalledDraftLine[];
  /** All groups of the split, billed ones included; empty without split invoicing. */
  groups: readonly BearerGroup[];
};

function invoicesOfBearer({ order, bearer }: TakeOverParams): OrderInvoice[] {
  return (order.invoices ?? []).filter(
    (invoice) => (invoice.cost_bearer ?? CostBearer.CUSTOMER) === bearer,
  );
}

function hasLine(invoice: OrderInvoice, lineId: string | undefined): boolean {
  return (
    !!lineId &&
    (invoice.items ?? []).some(
      (item) => item.workshop_task_line_item_id === lineId,
    )
  );
}

/**
 * Per line the credited invoice that carried it last, newest first. An older one never counts for a line: the
 * user may have removed its discount since.
 */
function creditedSources(params: TakeOverParams): CreditedInvoice[] {
  const newestFirst = invoicesOfBearer(params)
    .filter(
      (invoice): invoice is CreditedInvoice => !!invoice.fully_credited_at,
    )
    .sort(
      (a, b) => b.fully_credited_at.getTime() - a.fully_credited_at.getTime(),
    );
  const found = new Set(
    params.lines.map((line) =>
      newestFirst.find((invoice) => hasLine(invoice, line.id)),
    ),
  );
  return newestFirst.filter((invoice) => found.has(invoice));
}

function hasDiscount(invoice: StoredDiscount): boolean {
  return (
    !!invoice.global_discount_type && invoice.global_discount_value != null
  );
}

/** Whether a flat amount (EUR net) is not above the net sum of the lines. */
export function flatDiscountFits(
  value: Prisma.Decimal,
  lines: TotalledDraftLine[],
): boolean {
  const net = billedInvoiceLines(lines).reduce(
    (sum, line) =>
      sum.add(
        lineNetBeforeGlobalDiscount(line).toDecimalPlaces(
          2,
          Prisma.Decimal.ROUND_HALF_UP,
        ),
      ),
    new Prisma.Decimal(0),
  );
  return value.lte(net);
}

/** One amount is deducted once: not with its lines on two drafts, and not when they were billed again since. */
function isAmountUnused(
  source: CreditedInvoice,
  params: TakeOverParams,
): boolean {
  const sharing = params.groups.filter(
    (group) =>
      group.costBearer === params.bearer &&
      group.lines.some((line) => hasLine(source, line.id)),
  );
  const billedAgain = invoicesOfBearer(params).some(
    (other) =>
      other !== source &&
      (!other.fully_credited_at ||
        other.fully_credited_at > source.fully_credited_at) &&
      (other.items ?? []).some((item) =>
        hasLine(source, item.workshop_task_line_item_id ?? undefined),
      ),
  );
  return sharing.length <= 1 && !billedAgain;
}

function samePercentage(a: StoredDiscount, b: StoredDiscount): boolean {
  return (
    a.global_discount_type === DiscountType.PERCENTAGE &&
    b.global_discount_type === DiscountType.PERCENTAGE &&
    new Prisma.Decimal(a.global_discount_value ?? 0).equals(
      b.global_discount_value ?? 0,
    )
  );
}

/** Whether the new draft gets the discount of `newest`, the newest source that has one. */
function takesDiscount(
  newest: CreditedInvoice,
  sources: CreditedInvoice[],
  params: TakeOverParams,
): boolean {
  if (newest.global_discount_type === DiscountType.PERCENTAGE) {
    return sources.every((source) => samePercentage(source, newest));
  }
  return (
    sources.length === 1 &&
    flatDiscountFits(newest.global_discount_value!, params.lines) &&
    isAmountUnused(newest, params)
  );
}

function discountColumns(source: StoredDiscount): TakenOverColumns {
  return {
    global_discount_type: source.global_discount_type,
    global_discount_value: source.global_discount_value,
    ...(source.global_discount_target_gross
      ? { global_discount_target_gross: source.global_discount_target_gross }
      : {}),
  };
}

/** Totals of a new draft and what it takes over from the fully credited invoice its lines were on (AUT-4829). */
export function takeOverFromCredited(params: TakeOverParams): {
  totals: InvoiceTotals;
  takenOver: TakenOverColumns;
  discountTakeover?: DiscountTakeover;
} {
  const sources = creditedSources(params);
  const source = sources.find(hasDiscount);
  const discount: TakenOverColumns =
    source && takesDiscount(source, sources, params)
      ? discountColumns(source)
      : {};
  const notes = sources.find((invoice) => invoice.notes?.trim())?.notes;
  return {
    totals: calculateInvoiceTotals(
      params.lines,
      discount.global_discount_type,
      discount.global_discount_value,
      discount.global_discount_target_gross,
    ),
    takenOver: {
      ...discount,
      ...(source ? { discount_source_invoice_id: source.id } : {}),
      ...(notes ? { notes } : {}),
    },
    discountTakeover: presentDiscountTakeover(discount, source),
  };
}

/** The document discount a refreshed draft keeps; a taken-over amount that no longer fits is dropped. */
export function discountAfterRefresh(
  draft: StoredDiscount & { discount_source_invoice_id?: string | null },
  lines: TotalledDraftLine[],
): {
  type: DiscountType | null;
  value: Prisma.Decimal | null;
  targetGross: Prisma.Decimal | null;
  dropped: boolean;
} {
  const type = draft.global_discount_type ?? null;
  const value = draft.global_discount_value ?? null;
  const dropped =
    !!draft.discount_source_invoice_id &&
    type === DiscountType.FLAT_AMOUNT &&
    value !== null &&
    !flatDiscountFits(value, lines);
  return dropped
    ? { type: null, value: null, targetGross: null, dropped }
    : {
        type,
        value,
        targetGross: draft.global_discount_target_gross ?? null,
        dropped,
      };
}
