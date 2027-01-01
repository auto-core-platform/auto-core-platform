import {
  assertEstimateApprovedOrAcknowledged,
  type EstimateGateActor,
} from '../workshop/workshop-estimate-approval-gate.js';
import { ConflictException } from '@nestjs/common';
import { CostBearer, InvoiceStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateDraftInvoiceDto } from './dto/create-draft-invoice.dto.js';
import {
  assertOrderInvoiceable,
  altteilContext,
  buildDraftInvoiceItems,
  buildDraftInvoiceLinesFromOrder,
  type DraftInvoiceLineItemInput,
  loadAndLockWorkshopOrderForInvoice,
  persistDraftInvoice,
  sortedBillableLinesOfTask,
  sortTasksForInvoice,
  type WorkshopOrderForDraftInvoice,
} from './invoice-creation.helpers.js';
import { takeOverFromCredited } from './invoice-credited-source.helpers.js';
import {
  applyPayerLaborRate,
  buildInternalSettlementSummary,
  effectiveLineCostBearer,
  splitLinesByCostBearer,
  type CostBearerLineGroup,
  type InternalSettlementSummary,
} from './invoice-split.helpers.js';
import { loadInvoicePerClaim, loadLineClaims } from './invoice-claim-links.js';
import { assertRecallBillingConfirmed } from './recall-billing.helpers.js';
import {
  approvedLineIds,
  loadPayerBook,
  paidFromSettings,
  PAID_BY_THIRD_PARTY,
} from './payer/third-party-payer.js';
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
  workshopOrderOnlyInternalWork,
} from '../common/errors/invoice-state-errors.js';
import {
  billedLineFilter,
  invoicesOfCurrentRound,
} from './invoice-billing-rounds.helpers.js';
import { orderPayerOf } from './payer/order-payer.js';
import { fixedLinePayer } from './payer/who-pays.js';

export const INVOICE_DRAFT_PAYER_CHANGED_CODE = 'INVOICE_DRAFT_PAYER_CHANGED';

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

/** Split of the tagged lines, per claim when the vehicle's brand asks for it (or the draft was made so). */
async function splitOrderLines(
  tx: Prisma.TransactionClient,
  params: SplitParams,
  lines: Awaited<ReturnType<typeof taggedBillableLines>>,
  perClaim?: boolean,
) {
  const paid = lines.some((line) =>
    PAID_BY_THIRD_PARTY.includes(line.cost_bearer),
  );
  return splitLinesByCostBearer(lines, {
    perClaim:
      perClaim ??
      (paid &&
        (await loadInvoicePerClaim(
          tx,
          params.tenantId,
          params.order.vehicle?.make_brand_id,
        ))),
  });
}

/**
 * The billable lines of the order, each tagged with its cost bearer, warranty claim and, for warranty
 * and goodwill, its payer. A payer chosen on the task counts for all such lines of the task.
 */
async function taggedBillableLines(
  tx: Prisma.TransactionClient,
  params: SplitParams,
) {
  const { order, tenantId, orderSiteId } = params;
  const lines = sortTasksForInvoice(order.tasks ?? []).flatMap((task) =>
    sortedBillableLinesOfTask(task).map((line) => ({
      line,
      task,
      bearer: effectiveLineCostBearer(task, line),
    })),
  );
  const paid = lines.filter((l) => PAID_BY_THIRD_PARTY.includes(l.bearer));
  const [book, approved, claims] =
    paid.length > 0
      ? await Promise.all([
          loadPayerBook(
            tx,
            {
              tenantId,
              siteId: orderSiteId,
              vehicleId: order.vehicle_id,
              brandId: order.vehicle?.make_brand_id ?? null,
            },
            paid.flatMap((l) => l.task.payer_customer_id ?? []),
          ),
          approvedLineIds(tx, tenantId, order.id, order.tasks ?? []),
          loadLineClaims(
            tx,
            tenantId,
            paid.map((l) => l.line.id),
          ),
        ])
      : [null, new Set<string>(), new Map<string, string>()];
  return lines.map(({ line, task, bearer }) => {
    const tagged = {
      ...line,
      cost_bearer: bearer,
      _warrantyClaimId: claims.get(line.id) ?? null,
    };
    if (!book || !PAID_BY_THIRD_PARTY.includes(bearer)) return tagged;
    const { choice: _payer } = fixedLinePayer({
      bearer,
      order,
      taskPayerId: task.payer_customer_id ?? null,
      book,
      fromSettings: paidFromSettings(task, line, approved),
    });
    return { ...tagged, _payer };
  });
}

async function planSplit(
  tx: Prisma.TransactionClient,
  params: SplitParams,
  excludeInvoiceId?: string,
  perClaim?: boolean,
) {
  const taggedLines = await taggedBillableLines(tx, params);
  if (taggedLines.length === 0) {
    throw workshopOrderNoBillableLines();
  }
  const split = await splitOrderLines(tx, params, taggedLines, perClaim);
  if (split.groups.length === 0) {
    throw workshopOrderOnlyInternalWork();
  }
  return {
    ...withoutBilledLines(split, params.order, excludeInvoiceId),
    allGroups: split.groups,
  };
}

/**
 * The group a draft of this cost bearer and payer stands for. The customer has one group, whoever the
 * draft is made out to (bill-to is checked on its own); warranty and goodwill need the same payer.
 */
export function groupForPayer<
  T extends Pick<CostBearerLineGroup, 'costBearer' | 'payer'> & {
    claimGroup?: string | null;
  },
>(
  groups: T[],
  bearer: CostBearer,
  payerCustomerId: string | null | undefined,
  /** AUT-4656: of a per-claim draft; null or absent takes any group of the payer. */
  claimGroup?: string | null,
): T | undefined {
  return groups.find(
    (group) =>
      group.costBearer === bearer &&
      (bearer === CostBearer.CUSTOMER ||
        (group.payer?.payerCustomerId === payerCustomerId &&
          (claimGroup == null || group.claimGroup === claimGroup))),
  );
}

/**
 * Whether an invoice of the current round keeps the still unbilled lines of this group from getting a draft
 * of their own. The customer is billed by one invoice per round. For warranty and goodwill only an open
 * draft to the same payer does (regenerating it takes the lines over): after an issued one, the rest of the
 * payer's work gets another invoice. An invoice naming no order line stands for a bearer with one payer.
 */
function isGroupInvoiced(
  group: CostBearerLineGroup,
  allGroups: CostBearerLineGroup[],
  order: WorkshopOrderForDraftInvoice,
): boolean {
  const onlyPayer =
    allGroups.filter((other) => other.costBearer === group.costBearer)
      .length === 1;
  return invoicesOfCurrentRound(order).some((invoice) => {
    const bearer = invoice.cost_bearer ?? CostBearer.CUSTOMER;
    if (bearer !== group.costBearer) return false;
    if (bearer === CostBearer.CUSTOMER) return true;
    const samePayer = !!groupForPayer([group], bearer, invoice.customer_id);
    const namesLines = (invoice.items ?? []).some(
      (item) => item.workshop_task_line_item_id,
    );
    if (!namesLines) return onlyPayer || samePayer;
    // AUT-4656: only a draft of the same claim group takes the lines over, also after the setting changed.
    const sameClaim = (invoice.claim_group ?? null) === group.claimGroup;
    return samePayer && sameClaim && invoice.status === InvoiceStatus.DRAFT;
  });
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

/** Who the group is billed to; a payer that cannot be picked blocks the draft. */
function payerOfGroup(params: SplitParams, group: CostBearerLineGroup) {
  const { order } = params;
  if (group.costBearer === CostBearer.CUSTOMER) {
    return {
      payerCustomerId: orderPayerOf(order).customerId!,
      laborHourlyRate: null,
    };
  }
  const { payer } = group;
  if (!payer?.payerCustomerId) throw payer!.error!;
  return {
    payerCustomerId: payer.payerCustomerId,
    laborHourlyRate: payer.laborHourlyRate,
  };
}

function groupLinesAndPayer(params: SplitParams, group: CostBearerLineGroup) {
  const payer = payerOfGroup(params, group);
  // The goodwill payer rate was already applied to the goodwill share of each labor line when the
  // lines were split; applying it again would overwrite that share.
  const billable = billableLinesOf(group, params.shopSupplies);
  const lines =
    group.costBearer === CostBearer.GOODWILL
      ? billable
      : applyPayerLaborRate(billable, payer.laborHourlyRate);
  // AUT-644: only the order's own payer can be a § 24 farmer.
  const altteil = altteilContext(
    group.costBearer === CostBearer.CUSTOMER ? params.order : {},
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
  allGroups: CostBearerLineGroup[],
) {
  const { order, tenantId, orderSiteId } = params;
  const { payer, lines } = groupLinesAndPayer(params, group);
  const { totals, takenOver } = takeOverFromCredited({
    order,
    bearer: group.costBearer,
    lines,
    groups: allGroups,
  });
  return persistDraftInvoice(tx, {
    order,
    itemsData: buildDraftInvoiceItems(lines, tenantId, params.tax.defaults),
    totals,
    takenOver,
    tenantId,
    orderSiteId,
    split: {
      costBearer: group.costBearer,
      payerCustomerId: payer.payerCustomerId,
      claimGroup: group.claimGroup,
    },
  });
}

/** AUT-3911: every billable line is paid by the dealership itself. */
export async function hasOnlyInternalWork(
  tx: Prisma.TransactionClient,
  params: SplitParams,
): Promise<boolean> {
  const { groups, internalLines } = await splitOrderLines(
    tx,
    params,
    await taggedBillableLines(tx, params),
  );
  return groups.length === 0 && internalLines.length > 0;
}

/**
 * AUT-640: one draft invoice per (cost bearer, payer). INTERNAL lines get no invoice, only a
 * settlement summary. Lines on an invoice (a cancelled one included: it is corrected by a credit note,
 * never recycled) are not billed again, and the customer is not invoiced twice when bill-to changed.
 */
export async function createSplitDraftInvoices(
  tx: Prisma.TransactionClient,
  params: SplitParams,
): Promise<SplitDraftInvoicesResult> {
  const { groups, allGroups, internalLines } = await planSplit(tx, params);

  const created: NonNullable<DraftInvoice>[] = [];
  for (const group of groups) {
    if (isGroupInvoiced(group, allGroups, params.order)) continue;
    const invoice = await createDraftForGroup(tx, params, group, allGroups);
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
    const { lineItems, itemsData } = buildDraftInvoiceLinesFromOrder(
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
    const { totals, takenOver } = takeOverFromCredited({
      order,
      bearer: CostBearer.CUSTOMER,
      lines: lineItems,
      groups: [],
    });
    return persistDraftInvoice(tx, {
      order,
      itemsData,
      totals,
      takenOver,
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
    /** AUT-4587: who the draft is made out to; tells two payers of one bearer apart. */
    payerCustomerId?: string;
    /** AUT-4656: the draft keeps the grouping it was made with, also after the brand setting changed. */
    claimGroup?: string | null;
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
  const bearer = costBearer ?? CostBearer.CUSTOMER;
  const claimGroup = params.claimGroup ?? null;
  const { groups } = await planSplit(tx, params, draftId, claimGroup !== null);
  const group = groupForPayer(
    groups,
    bearer,
    params.payerCustomerId,
    claimGroup,
  );
  if (group) return groupLinesAndPayer(params, group).lines;
  // The claim of a per-claim draft has no lines left: the draft is stale, its payer did not change.
  assertPayerUnchanged(
    groups.filter((g) => claimGroup === null || g.claimGroup === claimGroup),
    bearer,
  );
  return null;
}

/**
 * AUT-4587: the bearer still has lines, but for another payer (or none can be picked): the draft keeps
 * its recipient, so it can neither be issued nor regenerated.
 */
function assertPayerUnchanged(
  groups: CostBearerLineGroup[],
  bearer: CostBearer,
): void {
  const other = groups.find((group) => group.costBearer === bearer);
  if (!other) return;
  if (other.payer?.error) throw other.payer.error;
  throw new ConflictException({
    code: INVOICE_DRAFT_PAYER_CHANGED_CODE,
    message:
      'The payer changed after this draft was created. Discard this draft and create the drafts again.',
  });
}

/**
 * AUT-2422: cost bearers with billable lines on the order but no invoice to their payer yet. A draft of another
 * bearer must not be issued (or regenerated) while these lines would be left unbilled.
 */
export async function findUninvoicedBearers(
  tx: Prisma.TransactionClient,
  params: SplitParams,
): Promise<CostBearer[]> {
  // Planned without this round's invoices, so that every bearer is seen before its billed lines go.
  const { allGroups } = await planSplit(tx, {
    ...params,
    order: withoutCurrentRound(params.order),
  });
  const missing = openGroups(allGroups, params.order);
  return [...new Set(missing.map((group) => group.costBearer))];
}

/** The groups with lines on no invoice yet that a new draft would bill. */
function openGroups(
  allGroups: CostBearerLineGroup[],
  order: WorkshopOrderForDraftInvoice,
): CostBearerLineGroup[] {
  return unbilledGroups(allGroups, billedLineFilter(order)).filter(
    (group) => !isGroupInvoiced(group, allGroups, order),
  );
}

/**
 * AUT-4047: what each cost bearer would still be invoiced if the drafts were created now, priced on the
 * same path as the drafts (payer labor rate, goodwill share, shop supplies). Writes nothing.
 */
export async function previewCostBearerTotals(
  tx: Prisma.TransactionClient,
  params: SplitParams,
) {
  const { groups, internalLines } = await splitOrderLines(
    tx,
    params,
    await taggedBillableLines(tx, params),
  );
  // AUT-4049, AUT-4587: what is on an invoice is counted there, whoever would be proposed now.
  const planned = openGroups(groups, params.order).map((group) => {
    const payerMissing =
      group.payer !== undefined && !group.payer.payerCustomerId;
    const lines = payerMissing
      ? billableLinesOf(group, params.shopSupplies)
      : groupLinesAndPayer(params, group).lines;
    const { totals, discountTakeover } = takeOverFromCredited({
      order: params.order,
      bearer: group.costBearer,
      lines,
      groups,
    });
    return {
      costBearer: group.costBearer,
      payerCustomerId: group.payer?.payerCustomerId ?? null,
      payerMissing,
      lines,
      totals,
      discountTakeover,
    };
  });
  return {
    groups: planned,
    internal: buildInternalSettlementSummary(internalLines),
  };
}
