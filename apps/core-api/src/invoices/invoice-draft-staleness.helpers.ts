import { linePriceFields } from '../parts-pricing/parts-pricing.load.js';
import { INVOICE_ITEM_LINE_ORDER } from '../sales/helpers/document-line-order.js';
import { assertEstimateApprovedOrAcknowledged } from '../workshop/workshop-estimate-approval-gate.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  CostBearer,
  InvoiceStatus,
  Prisma,
  SalesOrderStatus,
} from '@prisma/client';
import {
  assertOrderInvoiceable,
  buildDraftInvoiceItems,
  calculateInvoiceTotals,
  loadAndLockWorkshopOrderForInvoice,
  type DraftInvoiceLineItemInput,
  type WorkshopOrderForDraftInvoice,
} from './invoice-creation.helpers.js';
import { discountAfterRefresh } from './invoice-credited-source.helpers.js';
import { DISCOUNT_SOURCE_INCLUDE } from './invoice-discount-takeover.js';
import {
  buildCurrentDraftLines,
  findUninvoicedBearers,
  isSplitInvoicingEnabled,
} from './invoice-split-creation.helpers.js';
import { claimsOfInvoiceLines, withClaimLinks } from './invoice-claim-links.js';
import { assertRecallBillingConfirmed } from './recall-billing.helpers.js';
import { loadDefaultRevenueGroups } from '../finance/default-revenue-groups.helpers.js';
import { loadLineTaxContext } from './line-tax-rate.js';
import { loadShopSuppliesSettings } from './shop-supplies.helpers.js';
import { lockInvoiceRowForUpdate } from './invoice-snapshot-commit.service.js';
import { omitInvoiceSnapshot } from './invoice-response.mapper.js';
import { stripVehicleIdentityResolutionState } from '../vehicle/vehicle-identity.util.js';
import { invoiceNotDraft } from '../common/errors/invoice-state-errors.js';
import { assertWorkshopInvoiceNotBelowZero } from '../workshop/workshop-deduction-line.js';
import { releaseOrderReservations } from '../sales/helpers/sales-order-reservation.helpers.js';

const INVOICE_DRAFT_STALE_CODE = 'INVOICE_DRAFT_STALE';
const INVOICE_DRAFT_COST_BEARER_MISSING_CODE =
  'INVOICE_DRAFT_COST_BEARER_MISSING';

const MAX_LISTED_CHANGES = 5;

type DraftItemRow = {
  workshop_task_line_item_id: string | null;
  description: string;
  quantity: Prisma.Decimal | number | string;
  unit_price: Prisma.Decimal | number | string;
  tax_rate: Prisma.Decimal | number | string;
  tax_reason?: string | null;
  is_shop_supplies: boolean;
  core_value_net?: Prisma.Decimal | number | string | null;
  line_discount_type?: Prisma.InvoiceItemUncheckedCreateInput['line_discount_type'];
  line_discount_value?: Prisma.Decimal | number | string | null;
  discount_overridden?: boolean;
  order_discount_type?: Prisma.InvoiceItemUncheckedCreateInput['line_discount_type'];
  order_discount_value?: Prisma.Decimal | number | string | null;
  is_free_of_charge?: boolean;
};

/** AUT-4354: the discount the draft line took from the order, which a change on the draft does not alter. */
function takenFromOrder(item: DraftItemRow) {
  return item.discount_overridden
    ? { ...item, line_discount_value: item.order_discount_value }
    : item;
}

type DraftForCheck = {
  id: string;
  status: InvoiceStatus;
  workshop_order_id: string | null;
  site_id: string | null;
  cost_bearer: CostBearer | null;
  customer_id?: string;
  claim_group?: string | null;
  global_discount_type?: DraftItemRow['line_discount_type'];
  global_discount_value?: Prisma.Decimal | null;
  global_discount_target_gross?: Prisma.Decimal | null;
  items: DraftItemRow[];
};

interface DraftLineChanges {
  added: string[];
  removed: string[];
  changed: string[];
}

/** `withDiscount`: AUT-4354, only for an order line that sets one; else a discount is the draft's own (AUT-4046). */
function fingerprint(
  row: {
    description: string;
    quantity: Prisma.Decimal | number | string;
    unit_price?: Prisma.Decimal | number | string;
    tax_rate?: Prisma.Decimal | number | string;
    tax_reason?: string | null;
    line_discount_value?: Prisma.Decimal | number | string | null;
    core_value_net?: Prisma.Decimal | number | string | null;
    free_of_charge?: boolean | null;
    is_free_of_charge?: boolean;
  },
  withDiscount: boolean,
): string {
  return [
    row.description,
    new Prisma.Decimal(row.quantity).toFixed(3),
    new Prisma.Decimal(row.unit_price ?? 0).toFixed(2),
    new Prisma.Decimal(row.tax_rate ?? 0).toFixed(2),
    // Only a 0 % line carries its reason onto the invoice.
    new Prisma.Decimal(row.tax_rate ?? 0).isZero()
      ? (row.tax_reason ?? '')
      : '',
    withDiscount
      ? new Prisma.Decimal(row.line_discount_value ?? 0).toFixed(2)
      : '',
    new Prisma.Decimal(row.core_value_net ?? 0).toFixed(2),
    // AUT-4775: the invoice says "kostenlos" instead of the amount.
    row.free_of_charge || row.is_free_of_charge ? 'free' : '',
  ].join('|');
}

function keyed<T extends { id?: string | null; description: string }>(
  rows: T[],
): Map<string, T> {
  const seen = new Map<string, number>();
  const result = new Map<string, T>();
  for (const row of rows) {
    const base = row.id ?? `extra:${row.description}`;
    const index = seen.get(base) ?? 0;
    seen.set(base, index + 1);
    result.set(`${base}#${index}`, row);
  }
  return result;
}

/** Lines of the draft vs. the lines the order would produce now (description, quantity, price, tax, free mark). */
export function diffDraftLines(
  items: DraftItemRow[],
  expected: DraftInvoiceLineItemInput[],
): DraftLineChanges {
  const have = keyed(
    items.map((item) => ({ ...item, id: item.workshop_task_line_item_id })),
  );
  const want = keyed(
    expected.map((line) => ({
      ...line,
      id: line.id ?? null,
      unit_price: line.unit_price ?? line.unitPrice,
      tax_rate: line.tax_rate ?? line.taxRate,
    })),
  );
  const changes: DraftLineChanges = { added: [], removed: [], changed: [] };
  for (const [key, line] of want) {
    const existing = have.get(key);
    if (!existing) {
      changes.added.push(line.description);
      continue;
    }
    const discounted = line.line_discount_type != null;
    const taken = takenFromOrder(existing);
    if (fingerprint(taken, discounted) !== fingerprint(line, discounted)) {
      changes.changed.push(line.description);
    }
  }
  for (const [key, item] of have) {
    if (!want.has(key)) changes.removed.push(item.description);
  }
  return changes;
}

function hasChanges(changes: DraftLineChanges): boolean {
  return (
    changes.added.length + changes.removed.length + changes.changed.length > 0
  );
}

function capped(changes: DraftLineChanges): DraftLineChanges {
  return {
    added: changes.added.slice(0, MAX_LISTED_CHANGES),
    removed: changes.removed.slice(0, MAX_LISTED_CHANGES),
    changed: changes.changed.slice(0, MAX_LISTED_CHANGES),
  };
}

async function loadCurrentLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: DraftForCheck,
  order: WorkshopOrderForDraftInvoice,
) {
  const siteId = invoice.site_id ?? order.site_id!;
  const [splitInvoicing, shopSupplies, tax] = await Promise.all([
    isSplitInvoicingEnabled(tx, tenantId),
    loadShopSuppliesSettings(tx, tenantId, siteId),
    loadLineTaxContext(tx, tenantId, siteId),
  ]);
  return buildCurrentDraftLines(tx, {
    order,
    tenantId,
    orderSiteId: siteId,
    shopSupplies,
    tax,
    costBearer: invoice.cost_bearer,
    payerCustomerId: invoice.customer_id,
    claimGroup: invoice.claim_group,
    splitInvoicing,
    draftId: invoice.id,
  });
}

/** Loads the order of a draft, locking its tasks first (same lock order as draft creation). */
export async function loadLockedOrderForDraft(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: DraftForCheck,
) {
  if (!invoice.workshop_order_id || !invoice.site_id) {
    throw new BadRequestException('Invoice is not linked to a workshop order');
  }
  return loadAndLockWorkshopOrderForInvoice(
    tx,
    tenantId,
    invoice.site_id,
    invoice.workshop_order_id,
  );
}

/** Split invoicing: lines of another cost bearer without an invoice would stay unbilled. */
async function assertNoUnbilledBearer(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: DraftForCheck,
  order: WorkshopOrderForDraftInvoice,
): Promise<void> {
  const siteId = invoice.site_id ?? order.site_id!;
  if (!(await isSplitInvoicingEnabled(tx, tenantId))) return;
  const missing = await findUninvoicedBearers(tx, {
    order,
    tenantId,
    orderSiteId: siteId,
    shopSupplies: await loadShopSuppliesSettings(tx, tenantId, siteId),
    tax: await loadLineTaxContext(tx, tenantId, siteId),
  });
  if (missing.length === 0) return;
  throw new ConflictException({
    code: INVOICE_DRAFT_COST_BEARER_MISSING_CODE,
    message:
      'The order has lines for another cost bearer without a draft. Discard this draft and create the drafts again.',
    missingCostBearers: missing,
  });
}

/**
 * AUT-2422: a draft is only issued while it still matches the order. Refuses with a stable code
 * and the changed lines, so the user can regenerate the draft or discard it.
 */
export async function assertDraftMatchesOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: DraftForCheck,
  order: WorkshopOrderForDraftInvoice,
): Promise<void> {
  let expected: DraftInvoiceLineItemInput[] | null;
  try {
    expected = await loadCurrentLines(tx, tenantId, invoice, order);
  } catch (error) {
    // No billable lines left on the order: the draft is stale, not a request error.
    if (!(error instanceof BadRequestException)) throw error;
    expected = null;
  }
  const changes = diffDraftLines(invoice.items, expected ?? []);
  if (expected !== null && !hasChanges(changes)) {
    await assertNoUnbilledBearer(tx, tenantId, invoice, order);
    return;
  }
  throw new ConflictException({
    code: INVOICE_DRAFT_STALE_CODE,
    message:
      'The order changed after this draft was created. Regenerate the draft.',
    changes: capped(changes),
  });
}

const DRAFT_INCLUDE = {
  items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
  customer: true,
  vehicle: true,
  workshop_order: true,
  ...DISCOUNT_SOURCE_INCLUDE,
} satisfies Prisma.InvoiceInclude;

async function findDraft(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  authorizedSiteIds: readonly string[],
) {
  const invoice = await tx.invoice.findFirst({
    where: {
      id: invoiceId,
      tenant_id: tenantId,
      site_id: { in: [...authorizedSiteIds] },
    },
    include: DRAFT_INCLUDE,
  });
  if (!invoice) throw new NotFoundException('Invoice not found');
  if (!invoice.workshop_order_id) {
    throw new BadRequestException('Invoice is not linked to a workshop order');
  }
  if (invoice.status !== InvoiceStatus.DRAFT) {
    throw invoiceNotDraft();
  }
  return invoice;
}

/**
 * AUT-4354: the order line's discount; a removed one (0 % on the workshop line) is none, as the draft stores it.
 */
function orderDiscount(line: DraftInvoiceLineItemInput) {
  const none = new Prisma.Decimal(line.line_discount_value ?? 0).isZero();
  return none
    ? { type: null, value: null }
    : {
        type: line.line_discount_type ?? null,
        value: line.line_discount_value,
      };
}

/** A change on the draft stays while the order's discount is the one it replaced, or is gone. */
function keepsDraftChange(
  order: ReturnType<typeof orderDiscount>,
  previous: DraftItemRow,
): boolean {
  if (!order.type) return true;
  return (
    order.type === (previous.order_discount_type ?? null) &&
    new Prisma.Decimal(order.value ?? 0).equals(
      previous.order_discount_value ?? 0,
    )
  );
}

/** A regenerated line with the discount the user set on the draft, where it still applies. */
export function withDraftDiscount(
  line: DraftInvoiceLineItemInput,
  previous: DraftItemRow | undefined,
): DraftInvoiceLineItemInput {
  if (!previous) return line;
  const own = {
    line_discount_type: previous.line_discount_type,
    line_discount_value: previous.line_discount_value,
  };
  const order = orderDiscount(line);
  if (previous.discount_overridden && keepsDraftChange(order, previous)) {
    return {
      ...line,
      ...own,
      discount_overridden: true,
      order_discount_type: order.type,
      order_discount_value: order.value,
      ...(line.price_source ? linePriceFields() : {}),
    };
  }
  return previous.line_discount_type && !line.line_discount_type
    ? { ...line, ...own }
    : line;
}

/**
 * AUT-2422: replaces the lines of a workshop draft by the current billable lines of its order.
 * Discounts the user set on the draft stay (per line where the order line still exists and has none itself).
 */
export async function executeRegenerateDraftInvoice(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    invoiceId: string;
    authorizedSiteIds: readonly string[];
    recallBillingConfirmed?: boolean;
  },
) {
  const { tenantId, invoiceId, authorizedSiteIds } = params;
  const unlocked = await findDraft(tx, tenantId, invoiceId, authorizedSiteIds);
  const order = await loadLockedOrderForDraft(tx, tenantId, unlocked);
  // AUT-3317: an issue or a discount change may have committed while waiting; same lock order as issue.
  await lockInvoiceRowForUpdate(tx, tenantId, invoiceId);
  const draft = await findDraft(tx, tenantId, invoiceId, authorizedSiteIds);
  assertOrderInvoiceable(order, { splitInvoicing: true });
  // AUT-3871, AUT-3894: regenerating takes over the order lines, so the estimate gate applies to them again.
  await assertEstimateApprovedOrAcknowledged(tx, {
    tenantId,
    orderId: order.id,
  });
  const lines = await loadCurrentLines(tx, tenantId, draft, order);
  if (!lines) {
    throw new ConflictException(
      'The order has no billable lines left for this draft. Discard the draft.',
    );
  }
  await assertNoUnbilledBearer(tx, tenantId, draft, order);
  const splitInvoicing = await isSplitInvoicingEnabled(tx, tenantId);
  if (!splitInvoicing) {
    await assertRecallBillingConfirmed(tx, {
      tenantId,
      order,
      lines,
      confirmed: params.recallBillingConfirmed,
    });
  }
  const kept = new Map(
    draft.items
      .filter((item) => item.workshop_task_line_item_id)
      .map((item) => [item.workshop_task_line_item_id!, item]),
  );
  const withDiscounts = lines.map((line) =>
    withDraftDiscount(line, line.id ? kept.get(line.id) : undefined),
  );
  const discount = discountAfterRefresh(draft, withDiscounts);
  const totals = calculateInvoiceTotals(
    withDiscounts,
    discount.type,
    discount.value,
    discount.targetGross,
  );
  assertWorkshopInvoiceNotBelowZero(totals.totalGross);
  const defaults = await loadDefaultRevenueGroups(tx, tenantId);
  const { items, warrantyClaimId } = withClaimLinks(
    buildDraftInvoiceItems(withDiscounts, tenantId, defaults),
    await claimsOfInvoiceLines(tx, {
      tenantId,
      costBearer: draft.cost_bearer,
      splitInvoicing,
      order,
      lineIds: withDiscounts.map((line) => line.id),
    }),
  );
  await tx.invoiceItem.deleteMany({
    where: { tenant_id: tenantId, invoice_id: invoiceId },
  });
  await tx.invoice.update({
    where: { id: invoiceId },
    data: {
      total_net: totals.totalNet,
      total_tax: totals.totalTax,
      total_gross: totals.totalGross,
      // AUT-4829: the link stays, so the draft says that the amount was not taken over.
      ...(discount.dropped
        ? {
            global_discount_type: null,
            global_discount_value: null,
            global_discount_target_gross: null,
          }
        : {}),
      warranty_claim_id: warrantyClaimId,
      items: { create: items },
    },
  });
  const updated = await tx.invoice.findFirst({
    where: { id: invoiceId, tenant_id: tenantId },
    include: DRAFT_INCLUDE,
  });
  if (!updated) throw new NotFoundException('Invoice not found');
  return omitInvoiceSnapshot({
    ...updated,
    vehicle: updated.vehicle
      ? stripVehicleIdentityResolutionState(updated.vehicle)
      : updated.vehicle,
  });
}

/** The draft to discard: it must come from an order at one of the caller's authorized sites. */
async function findDiscardableDraft(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; invoiceId: string; authorizedSiteIds: string[] },
) {
  const invoice = await tx.invoice.findFirst({
    where: { id: params.invoiceId, tenant_id: params.tenantId },
    select: {
      id: true,
      status: true,
      site_id: true,
      workshop_order_id: true,
      sales_order_id: true,
    },
  });
  const otherSite =
    !invoice || !params.authorizedSiteIds.includes(invoice.site_id ?? '');
  if (!invoice || otherSite) throw new NotFoundException('Invoice not found');
  if (!invoice.workshop_order_id && !invoice.sales_order_id) {
    throw new BadRequestException('Invoice is not linked to an order');
  }
  if (invoice.status !== InvoiceStatus.DRAFT) {
    throw invoiceNotDraft();
  }
  return invoice;
}

/**
 * AUT-2422 / AUT-3316: discards a workshop or sales draft (never an issued invoice). Picks and
 * workshop reservations belong to the order lines, not to the draft, so they stay.
 * Creating a sales draft confirms a DRAFT order, so a CONFIRMED order goes back to DRAFT and, holding
 * no stock as a draft, frees its sales reservation (AUT-3363).
 */
export async function executeDiscardDraftInvoice(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; invoiceId: string; authorizedSiteIds: string[] },
) {
  const { tenantId, invoiceId } = params;
  const draft = await findDiscardableDraft(tx, params);
  const deleted = await tx.invoice.deleteMany({
    where: {
      id: invoiceId,
      tenant_id: tenantId,
      status: InvoiceStatus.DRAFT,
    },
  });
  if (deleted.count !== 1) {
    throw invoiceNotDraft();
  }
  if (draft.sales_order_id) {
    // AUT-3333: the hidden order of an invoice without an order goes with its draft.
    await tx.salesOrder.deleteMany({
      where: {
        id: draft.sales_order_id,
        tenant_id: tenantId,
        invoice_only: true,
      },
    });
    const reverted = await tx.salesOrder.updateMany({
      where: {
        id: draft.sales_order_id,
        tenant_id: tenantId,
        status: SalesOrderStatus.CONFIRMED,
      },
      data: { status: SalesOrderStatus.DRAFT },
    });
    // AUT-3363: a draft holds no stock.
    if (reverted.count > 0) {
      await releaseOrderReservations(tx, tenantId, draft.sales_order_id);
    }
  }
  return { id: draft.id, discarded: true as const };
}
