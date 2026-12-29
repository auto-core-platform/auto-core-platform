import {
  CostBearer,
  Prisma,
  WarrantyApprovalStatus,
  WarrantyClaimType,
  WorkshopLineItemType,
  WorkshopOrderStatus,
} from '@prisma/client';

export const WARRANTY_APPROVAL_ERROR_CODES = {
  LINE_NOT_ON_ORDER: 'WARRANTY_APPROVAL_LINE_NOT_ON_ORDER',
  ORDER_CLOSED: 'WARRANTY_APPROVAL_ORDER_CLOSED',
  ANSWER_INCOMPLETE: 'WARRANTY_APPROVAL_ANSWER_INCOMPLETE',
  CLAIM_EXISTS: 'WARRANTY_APPROVAL_CLAIM_EXISTS',
  NOT_APPROVED: 'WARRANTY_APPROVAL_NOT_APPROVED',
  NOT_ANSWERED: 'WARRANTY_APPROVAL_NOT_ANSWERED',
  DEALER_NEEDS_REFUSAL: 'WARRANTY_APPROVAL_DEALER_NEEDS_REFUSAL',
  NO_DONE_LINES: 'WARRANTY_APPROVAL_NO_DONE_LINES',
  REPLACED: 'WARRANTY_APPROVAL_REPLACED',
} as const;

/** The approval ends soon when this many days or fewer are left. */
export const WARRANTY_APPROVAL_ENDS_SOON_DAYS = 3;

export type WarrantyApprovalHint =
  | 'AWAITING_ANSWER'
  | 'WORK_STARTED_WITHOUT_ANSWER'
  | 'ENDS_SOON'
  | 'EXPIRED'
  | 'OVER_MAXIMUM';

export function isApprovedStatus(status: WarrantyApprovalStatus): boolean {
  return (
    status === WarrantyApprovalStatus.APPROVED ||
    status === WarrantyApprovalStatus.APPROVED_IN_PART
  );
}

/** Orders that are billed or cancelled: no hint about their approvals helps any more. */
export function isOrderSettled(status: WorkshopOrderStatus): boolean {
  return (
    status === WorkshopOrderStatus.INVOICED ||
    status === WorkshopOrderStatus.CANCELLED
  );
}

export interface ApprovalTerms {
  status: WarrantyApprovalStatus;
  partsSharePct: Prisma.Decimal | null;
  laborSharePct: Prisma.Decimal | null;
  maxAmountNet: Prisma.Decimal | null;
}

export interface RepairLine {
  lineItemId: string;
  type: WorkshopLineItemType;
  netAmount: Prisma.Decimal;
}

export interface ProposedLine extends RepairLine {
  /** Share of the line the customer pays, 0-100, as stored on a GOODWILL line. */
  customerSharePct: Prisma.Decimal;
  manufacturerNet: Prisma.Decimal;
}

export interface ShareProposal {
  lines: ProposedLine[];
  workNet: Prisma.Decimal;
  manufacturerNet: Prisma.Decimal;
  restNet: Prisma.Decimal;
  overMaximumNet: Prisma.Decimal;
}

const HUNDRED = new Prisma.Decimal(100);
const ZERO = new Prisma.Decimal(0);
const HALF_UP = Prisma.Decimal.ROUND_HALF_UP;

function sum(values: Prisma.Decimal[]): Prisma.Decimal {
  return values.reduce((total, value) => total.plus(value), ZERO);
}

/**
 * Who pays what of the work. The manufacturer takes the parts share of part lines and the labour share of all
 * other lines. Work above the approved maximum is not covered, so every share shrinks by maximum / work. The
 * customer share is rounded up to two decimals, so the manufacturer never pays more than approved, and the
 * manufacturer part is the line net less the customer part, exactly as a goodwill line is split on the invoice.
 */
export function proposeShares(
  terms: ApprovalTerms,
  lines: RepairLine[],
): ShareProposal {
  const workNet = sum(lines.map((line) => line.netAmount));
  const approved = isApprovedStatus(terms.status);
  const max = approved ? terms.maxAmountNet : null;
  const covered =
    max && workNet.gt(max) ? max.div(workNet) : new Prisma.Decimal(1);
  const proposed = lines.map((line) => {
    const share = approved
      ? ((line.type === WorkshopLineItemType.PART
          ? terms.partsSharePct
          : terms.laborSharePct) ?? ZERO)
      : ZERO;
    const customerSharePct = HUNDRED.minus(
      share.times(covered),
    ).toDecimalPlaces(2, Prisma.Decimal.ROUND_UP);
    const customerNet = line.netAmount
      .times(customerSharePct)
      .div(HUNDRED)
      .toDecimalPlaces(2, HALF_UP);
    return {
      ...line,
      customerSharePct,
      manufacturerNet: line.netAmount.minus(customerNet),
    };
  });
  const manufacturerNet = sum(proposed.map((line) => line.manufacturerNet));
  return {
    lines: proposed,
    workNet,
    manufacturerNet,
    restNet: workNet.minus(manufacturerNet),
    overMaximumNet:
      max && workNet.gt(max) ? workNet.minus(max) : new Prisma.Decimal(0),
  };
}

type AppliedShare = {
  lineItemId: string;
  costBearer: CostBearer;
  customerSharePct: Prisma.Decimal | null;
};

/**
 * AUT-4749: applying reprices lines, so the shares are worked out again from the new prices; these are the ones
 * to write again, so the stored share always fits the price the line has.
 */
export function changedShares<T extends AppliedShare>(
  applied: T[],
  next: T[],
): T[] {
  const before = new Map(applied.map((share) => [share.lineItemId, share]));
  return next.filter((share) => {
    const old = before.get(share.lineItemId);
    return (
      !!old &&
      (old.costBearer !== share.costBearer ||
        !new Prisma.Decimal(old.customerSharePct ?? 0).equals(
          share.customerSharePct ?? 0,
        ))
    );
  });
}

/**
 * The lines that were shared and are whole now: the work fits the maximum at the shop price but not at the
 * payer's. They keep the shop price, so the payer takes all of it without alternating between two prices.
 */
export function keptAtShopPrice(
  applied: AppliedShare[],
  changed: AppliedShare[],
): Set<string> {
  const shared = new Set(
    applied
      .filter((share) => share.customerSharePct?.gt(0))
      .map((share) => share.lineItemId),
  );
  return new Set(
    changed
      .filter((share) => !share.customerSharePct?.gt(0))
      .map((share) => share.lineItemId)
      .filter((id) => shared.has(id)),
  );
}

/** The bearer an approved line gets when the customer pays the rest. */
export function bearerForCustomerShare(
  type: WarrantyClaimType,
  customerSharePct: Prisma.Decimal,
): { costBearer: CostBearer; customerSharePct: Prisma.Decimal | null } {
  if (customerSharePct.gte(HUNDRED)) {
    return { costBearer: CostBearer.CUSTOMER, customerSharePct: null };
  }
  // Fully covered guarantee and statutory warranty are billed as warranty, goodwill stays goodwill.
  if (customerSharePct.isZero() && type !== WarrantyClaimType.KULANZ) {
    return { costBearer: CostBearer.WARRANTY, customerSharePct: null };
  }
  return { costBearer: CostBearer.GOODWILL, customerSharePct };
}

/** Whole days from `today` to the last valid day; negative once it is over. Both are `YYYY-MM-DD`. */
export function daysUntil(validUntil: string, today: string): number {
  return Math.round((Date.parse(validUntil) - Date.parse(today)) / 86_400_000);
}

export interface HintInput {
  status: WarrantyApprovalStatus;
  orderStatus: WorkshopOrderStatus;
  /** A later request that was approved replaces this one. */
  superseded: boolean;
  /** A claim was made from this request, so its validity no longer matters. */
  claimed: boolean;
  validUntil: string | null;
  today: string;
  overMaximum: boolean;
}

function awaitingHint(orderStatus: WorkshopOrderStatus): WarrantyApprovalHint {
  return orderStatus === WorkshopOrderStatus.IN_PROGRESS ||
    orderStatus === WorkshopOrderStatus.COMPLETED
    ? 'WORK_STARTED_WITHOUT_ANSWER'
    : 'AWAITING_ANSWER';
}

function validityHint(input: HintInput): WarrantyApprovalHint | null {
  if (input.claimed || !input.validUntil) return null;
  const days = daysUntil(input.validUntil, input.today);
  if (days < 0) return 'EXPIRED';
  return days <= WARRANTY_APPROVAL_ENDS_SOON_DAYS ? 'ENDS_SOON' : null;
}

/** Hints only: nothing here stops work or billing. */
export function approvalHints(input: HintInput): WarrantyApprovalHint[] {
  if (input.superseded || isOrderSettled(input.orderStatus)) return [];
  if (input.status === WarrantyApprovalStatus.ASKED) {
    return [awaitingHint(input.orderStatus)];
  }
  if (!isApprovedStatus(input.status)) return [];
  const validity = validityHint(input);
  return [
    ...(validity ? [validity] : []),
    ...(input.overMaximum ? (['OVER_MAXIMUM'] as const) : []),
  ];
}

/** True when a request counts as replaced: a later one that points at it was approved. */
export function supersededIds(
  requests: Array<{
    status: WarrantyApprovalStatus;
    previous_request_id: string | null;
  }>,
): Set<string> {
  return new Set(
    requests
      .filter((request) => isApprovedStatus(request.status))
      .flatMap((request) => request.previous_request_id ?? []),
  );
}

/** For the order list: does any approval that still matters lie in the past? */
export function hasExpiredApproval(
  orderStatus: WorkshopOrderStatus,
  requests: Array<{
    id: string;
    status: WarrantyApprovalStatus;
    previous_request_id: string | null;
    valid_until: Date | null;
    claims: unknown[];
  }>,
  today: string,
): boolean {
  const superseded = supersededIds(requests);
  return requests.some((request) =>
    approvalHints({
      status: request.status,
      orderStatus,
      superseded: superseded.has(request.id),
      claimed: request.claims.length > 0,
      validUntil: request.valid_until?.toISOString().slice(0, 10) ?? null,
      today,
      overMaximum: false,
    }).includes('EXPIRED'),
  );
}
