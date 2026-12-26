import {
  assertEstimateApprovedOrAcknowledged,
  type EstimateGateActor,
} from '../workshop/workshop-estimate-approval-gate.js';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { CostBearer, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateDraftInvoiceDto } from './dto/create-draft-invoice.dto.js';
import {
  assertOrderInvoiceable,
  altteilContext,
  buildDraftInvoiceItems,
  buildDraftInvoiceLinesFromOrder,
  calculateInvoiceTotals,
  type DraftInvoiceLineItemInput,
  loadAndLockWorkshopOrderForInvoice,
  persistDraftInvoice,
  sortedBillableLinesOfTask,
  sortTasksForInvoice,
  type WorkshopOrderForDraftInvoice,
} from './invoice-creation.helpers.js';
import {
  applyPayerLaborRate,
  buildInternalSettlementSummary,
  effectiveLineCostBearer,
  resolveCostBearerPayer,
  splitLinesByCostBearer,
  type CostBearerLineGroup,
  type CostBearerPayerResolution,
  type InternalSettlementSummary,
} from './invoice-split.helpers.js';
import { assertRecallBillingConfirmed } from './recall-billing.helpers.js';
import {
  loadLineTaxContext,
  withLineTaxRates,
  type LineTaxContext,
} from './line-tax-rate.js';
import { withAltteilVatLines } from './core-lines.js';
import {
  loadShopSuppliesSettings,
  withShopSupplies,
  type ShopSuppliesSettings,
} from './shop-supplies.helpers.js';
import {
  workshopOrderAlreadyInvoiced,
  workshopOrderNoBillableLines,
  workshopOrderNothingNewToBill,
} from '../common/errors/invoice-state-errors.js';
import {
  billedLineFilter,
  invoicesOfCurrentRound,
} from './invoice-billing-rounds.helpers.js';

type DraftInvoice = Awaited<ReturnType<typeof persistDraftInvoice>>;

export type SplitDraftInvoicesResult = NonNullable<DraftInvoice> & {
  invoices: NonNullable<DraftInvoice>[];
  internal_settlement: InternalSettlementSummary | null;
};

type SplitParams = {
  order: WorkshopOrderForDraftInvoice;
  tenantId: string;
  orderSiteId: string;
  shopSupplies: ShopSuppliesSettings | null;
  /** AUT-4343: VAT of the site's country and the revenue groups, loaded once per draft creation. */
  tax: LineTaxContext;
};

/** The billable lines of the order, each tagged with its effective cost bearer and warranty claim. */
function taggedBillableLines(order: WorkshopOrderForDraftInvoice) {
  return sortTasksForInvoice(order.tasks ?? []).flatMap((task) =>
    sortedBillableLinesOfTask(task).map((line) => ({
      ...line,
      cost_bearer: effectiveLineCostBearer(task, line),
      _warrantyClaimId: task.warranty_claim_id ?? null,
    })),
  );
}

function planSplit(
  order: WorkshopOrderForDraftInvoice,
  goodwillLaborRate: Prisma.Decimal | null,
  excludeInvoiceId?: string,
) {
  const taggedLines = taggedBillableLines(order);
  if (taggedLines.length === 0) {
    throw workshopOrderNoBillableLines();
  }
  const split = splitLinesByCostBearer(taggedLines, { goodwillLaborRate });
  if (split.groups.length === 0) {
    throw new BadRequestException(
      'Workshop order has only internal work: no invoice is created',
    );
  }
  return withoutBilledLines(split, order, excludeInvoiceId);
}

/** AUT-4049: a group only bills the lines that no counting invoice carries yet. */
function withoutBilledLines(
  split: ReturnType<typeof splitLinesByCostBearer>,
  order: WorkshopOrderForDraftInvoice,
  excludeInvoiceId?: string,
) {
  const groups = unbilledGroups(
    split.groups,
    billedLineFilter(order, excludeInvoiceId),
  );
  if (groups.length === 0) throw workshopOrderNothingNewToBill();
  return { ...split, groups };
}

function unbilledGroups(
  groups: CostBearerLineGroup[],
  isBilled: ReturnType<typeof billedLineFilter>,
) {
  return groups
    .map((group) => ({
      ...group,
      lines: group.lines.filter(
        (line) => !line.id || !isBilled(line.id, group.costBearer),
      ),
    }))
    .filter((group) => group.lines.length > 0);
}

/** The order as earlier billing rounds left it: without the invoices of the current round. */
export function withoutCurrentRound(
  order: WorkshopOrderForDraftInvoice,
): WorkshopOrderForDraftInvoice {
  const thisRound = new Set(invoicesOfCurrentRound(order));
  return {
    ...order,
    invoices: order.invoices?.filter((invoice) => !thisRound.has(invoice)),
  };
}

/**
 * Shop supplies are the customer's surcharge: they are worked out on the customer group only
 * (customer lines plus the customer share of goodwill lines), never on other cost bearers.
 */
function billableLinesOf(
  group: CostBearerLineGroup,
  shopSupplies: ShopSuppliesSettings | null,
) {
  return group.costBearer === CostBearer.CUSTOMER
    ? withShopSupplies(group.lines, shopSupplies)
    : group.lines;
}

async function groupLinesAndPayer(
  tx: Prisma.TransactionClient,
  params: SplitParams,
  group: CostBearerLineGroup,
  goodwillPayer: CostBearerPayerResolution | null,
) {
  const { order, tenantId, shopSupplies } = params;
  const payer =
    group.costBearer === CostBearer.CUSTOMER
      ? {
          payerCustomerId: (order.bill_to_customer_id ?? order.customer_id)!,
          laborHourlyRate: null,
        }
      : group.costBearer === CostBearer.GOODWILL && goodwillPayer
        ? goodwillPayer
        : await resolveCostBearerPayer(
            tx,
            tenantId,
            group.costBearer,
            order.vehicle?.make_brand_id ?? null,
          );
  // The goodwill payer rate was already applied to the goodwill share of each labor line when the
  // lines were split; applying it again would overwrite that share.
  const billable = billableLinesOf(group, shopSupplies);
  const lines =
    group.costBearer === CostBearer.GOODWILL
      ? billable
      : applyPayerLaborRate(billable, payer.laborHourlyRate);
  // AUT-644: only the order's own payer can be a § 24 farmer.
  const altteil = altteilContext(
    group.costBearer === CostBearer.CUSTOMER ? order : {},
    params.tax,
  );
  return {
    payer,
    lines: withAltteilVatLines(withLineTaxRates(lines, params.tax), altteil),
  };
}

async function createDraftForGroup(
  tx: Prisma.TransactionClient,
  params: SplitParams,
  group: CostBearerLineGroup,
  goodwillPayer: CostBearerPayerResolution | null,
) {
  const { order, tenantId, orderSiteId } = params;
  const { payer, lines } = await groupLinesAndPayer(
    tx,
    params,
    group,
    goodwillPayer,
  );
  return persistDraftInvoice(tx, {
    order,
    itemsData: buildDraftInvoiceItems(lines, tenantId, params.tax.defaults),
    totals: calculateInvoiceTotals(lines),
    tenantId,
    orderSiteId,
    split: {
      costBearer: group.costBearer,
      payerCustomerId: payer.payerCustomerId,
      warrantyClaimId: group.warrantyClaimId,
    },
  });
}

/**
 * The goodwill payer is needed before the lines are split, because its labor rate prices the goodwill
 * part of each hourly labor line. Only looked up when some goodwill line leaves a goodwill share.
 */
async function resolveGoodwillPayer(
  tx: Prisma.TransactionClient,
  params: SplitParams,
  invoicedBearers: ReadonlySet<CostBearer>,
): Promise<CostBearerPayerResolution | null> {
  const { order, tenantId } = params;
  if (invoicedBearers.has(CostBearer.GOODWILL)) return null;
  const hasGoodwillShare = (order.tasks ?? []).some((task) =>
    (task.line_items ?? []).some(
      (line) =>
        effectiveLineCostBearer(task, line) === CostBearer.GOODWILL &&
        !new Prisma.Decimal(line.customer_share_pct ?? 0).gte(100),
    ),
  );
  return hasGoodwillShare
    ? resolveCostBearerPayer(
        tx,
        tenantId,
        CostBearer.GOODWILL,
        order.vehicle?.make_brand_id ?? null,
      )
    : null;
}

/**
 * AUT-640: one draft invoice per (cost bearer, payer). INTERNAL lines get no invoice, only a
 * settlement summary. A cost bearer that already has an invoice (a cancelled one included: it is
 * corrected by a credit note, never recycled) is not invoiced again, even when bill-to or the payer
 * changed.
 */
export async function createSplitDraftInvoices(
  tx: Prisma.TransactionClient,
  params: SplitParams,
): Promise<SplitDraftInvoicesResult> {
  const invoicedBearers = new Set(
    invoicesOfCurrentRound(params.order).map((invoice) => invoice.cost_bearer),
  );
  const goodwillPayer = await resolveGoodwillPayer(tx, params, invoicedBearers);
  const { groups, internalLines } = planSplit(
    params.order,
    goodwillPayer?.laborHourlyRate ?? null,
  );

  const created: NonNullable<DraftInvoice>[] = [];
  for (const group of groups) {
    if (invoicedBearers.has(group.costBearer)) continue;
    const invoice = await createDraftForGroup(tx, params, group, goodwillPayer);
    if (invoice) created.push(invoice);
  }
  if (created.length === 0) {
    throw workshopOrderAlreadyInvoiced();
  }
  return {
    ...created[0],
    invoices: created,
    internal_settlement: buildInternalSettlementSummary(internalLines),
  };
}

export async function isSplitInvoicingEnabled(
  tx: Pick<Prisma.TransactionClient, 'financeSettings'>,
  tenantId: string,
): Promise<boolean> {
  const settings = await tx.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { split_invoicing_enabled: true },
  });
  return settings?.split_invoicing_enabled === true;
}

export async function executeCreateDraftInvoice(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  dto: CreateDraftInvoiceDto | { workshopOrderId: string },
  actor?: EstimateGateActor,
) {
  const runner = async (tx: Prisma.TransactionClient) => {
    const order = await loadAndLockWorkshopOrderForInvoice(
      tx,
      tenantId,
      siteId,
      dto.workshopOrderId,
    );
    const splitInvoicing = await isSplitInvoicingEnabled(tx, tenantId);
    const orderSiteId = assertOrderInvoiceable(order, { splitInvoicing });
    await assertEstimateApprovedOrAcknowledged(tx, {
      tenantId,
      orderId: dto.workshopOrderId,
      overrideReason:
        'estimateOverrideReason' in dto ? dto.estimateOverrideReason : null,
      actor,
    });
    const shopSupplies = await loadShopSuppliesSettings(
      tx,
      tenantId,
      orderSiteId,
    );
    const tax = await loadLineTaxContext(tx, tenantId, orderSiteId);
    if (splitInvoicing) {
      return createSplitDraftInvoices(tx, {
        order,
        tenantId,
        orderSiteId,
        shopSupplies,
        tax,
      });
    }
    const { lineItems, itemsData, totals } = buildDraftInvoiceLinesFromOrder(
      order,
      tenantId,
      shopSupplies,
      tax,
    );
    await assertRecallBillingConfirmed(tx, {
      tenantId,
      order,
      lines: lineItems,
      confirmed:
        'recallBillingConfirmed' in dto && dto.recallBillingConfirmed === true,
    });
    return persistDraftInvoice(tx, {
      order,
      itemsData,
      totals,
      tenantId,
      orderSiteId,
    });
  };

  if ('$transaction' in prisma && typeof prisma.$transaction === 'function') {
    return prisma.$transaction((tx) => runner(tx));
  }
  return runner(prisma);
}

/**
 * AUT-2422: the lines a draft of this cost bearer would get if it were created from the order now.
 * Returns null when the order no longer has billable lines for that bearer.
 */
export async function buildCurrentDraftLines(
  tx: Prisma.TransactionClient,
  params: SplitParams & {
    costBearer: CostBearer | null;
    splitInvoicing: boolean;
    /** The draft whose lines are being rebuilt: its own lines do not count as billed. */
    draftId?: string;
    /** AUT-4048: a read-only preview; a missing goodwill payer must not fail it. */
    tolerateMissingPayer?: boolean;
  },
): Promise<DraftInvoiceLineItemInput[] | null> {
  const { order, tenantId, shopSupplies, costBearer, splitInvoicing, draftId } =
    params;
  if (
    !splitInvoicing &&
    (costBearer ?? CostBearer.CUSTOMER) === CostBearer.CUSTOMER
  ) {
    return buildDraftInvoiceLinesFromOrder(
      order,
      tenantId,
      shopSupplies,
      params.tax,
      draftId,
    ).lineItems;
  }
  const resolvePayer = () => resolveGoodwillPayer(tx, params, new Set());
  const goodwillPayer = params.tolerateMissingPayer
    ? await unlessPayerUnresolved(resolvePayer)
    : await resolvePayer();
  const { groups } = planSplit(
    order,
    goodwillPayer?.laborHourlyRate ?? null,
    draftId,
  );
  const group = groups.find(
    (candidate) => candidate.costBearer === (costBearer ?? CostBearer.CUSTOMER),
  );
  if (!group) return null;
  return (await groupLinesAndPayer(tx, params, group, goodwillPayer)).lines;
}

/**
 * AUT-2422: cost bearers with billable lines on the order but no invoice yet. A draft of another
 * bearer must not be issued (or regenerated) while these lines would be left unbilled.
 */
export async function findUninvoicedBearers(
  tx: Prisma.TransactionClient,
  params: SplitParams,
): Promise<CostBearer[]> {
  const invoiced = new Set(
    invoicesOfCurrentRound(params.order).map((invoice) => invoice.cost_bearer),
  );
  const goodwillPayer = await resolveGoodwillPayer(tx, params, invoiced);
  // The drafts of this round carry their lines already: only what earlier rounds billed is left out.
  const { groups } = planSplit(
    withoutCurrentRound(params.order),
    goodwillPayer?.laborHourlyRate ?? null,
  );
  return groups
    .map((group) => group.costBearer)
    .filter((bearer) => !invoiced.has(bearer));
}

/** A payer that is not configured blocks the draft, not the preview: it is reported instead. */
async function unlessPayerUnresolved<T>(
  resolve: () => Promise<T>,
): Promise<T | null> {
  try {
    return await resolve();
  } catch (error) {
    if (error instanceof ConflictException) return null;
    throw error;
  }
}

/**
 * AUT-4047: what each cost bearer would be invoiced if the drafts were created now, priced on the
 * same path as the drafts (payer labor rate, goodwill share, shop supplies). Writes nothing.
 */
export async function previewCostBearerTotals(
  tx: Prisma.TransactionClient,
  params: SplitParams,
) {
  const goodwillPayer = await unlessPayerUnresolved(() =>
    resolveGoodwillPayer(tx, params, new Set()),
  );
  const { groups, internalLines } = splitLinesByCostBearer(
    taggedBillableLines(params.order),
    { goodwillLaborRate: goodwillPayer?.laborHourlyRate ?? null },
  );
  const planned = [];
  // AUT-4049: lines an earlier billing round invoiced are not billed again.
  const open = unbilledGroups(
    groups,
    billedLineFilter(withoutCurrentRound(params.order)),
  );
  for (const group of open) {
    const resolved = await unlessPayerUnresolved(() =>
      groupLinesAndPayer(tx, params, group, goodwillPayer),
    );
    planned.push({
      costBearer: group.costBearer,
      payerMissing: resolved === null,
      totals: calculateInvoiceTotals(
        resolved?.lines ?? billableLinesOf(group, params.shopSupplies),
      ),
    });
  }
  return {
    groups: planned,
    internal: buildInternalSettlementSummary(internalLines),
  };
}
