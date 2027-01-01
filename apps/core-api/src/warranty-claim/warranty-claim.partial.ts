import { UnprocessableEntityException } from '@nestjs/common';
import {
  CostBearer,
  Prisma,
  WarrantyClaimStatus,
  WarrantyClaimType,
} from '@prisma/client';
import { WARRANTY_CLAIM_ERROR_CODES } from './warranty-claim.rules.js';

type Amount = Prisma.Decimal | string | null;

/** AUT-4229: who can bear the difference. On a goodwill claim, goodwill is the side that just refused it. */
export const DIFFERENCE_BEARERS: Readonly<
  Record<WarrantyClaimType, readonly CostBearer[]>
> = {
  GARANTIE: ['CUSTOMER', 'GOODWILL', 'INTERNAL'],
  KULANZ: ['CUSTOMER', 'INTERNAL'],
  GEWAEHRLEISTUNG: ['CUSTOMER', 'GOODWILL', 'INTERNAL'],
};

/** What the manufacturer leaves open, or null when it did not promise less than was claimed. */
export function claimShortfall(
  claimed: Amount,
  approved: Amount,
): Prisma.Decimal | null {
  if (claimed === null || approved === null) return null;
  const difference = new Prisma.Decimal(claimed).minus(approved);
  return difference.gt(0) ? difference : null;
}

/** An approved claim, open or closed, whose promised amount is below the claimed one. */
export function isPartlyApproved(claim: {
  status: WarrantyClaimStatus;
  decisionOutcome: WarrantyClaimStatus | null;
  claimedAmountNet: string | null;
  approvedAmountNet: string | null;
}): boolean {
  const outcome = claim.decisionOutcome ?? claim.status;
  return (
    outcome === WarrantyClaimStatus.APPROVED &&
    claimShortfall(claim.claimedAmountNet, claim.approvedAmountNet) !== null
  );
}

/** The promised amount is at most the claimed one, and an approval promises more than nothing. */
export function isPromisedAmountPossible(
  claimed: Prisma.Decimal | null,
  approved: Prisma.Decimal,
  approval: boolean,
): boolean {
  if (claimed && approved.gt(claimed)) return false;
  return !(approval && approved.isZero());
}

export interface PromisedAmounts {
  type: WarrantyClaimType;
  status: WarrantyClaimStatus;
  claimed: Prisma.Decimal | null;
  approved: Prisma.Decimal | null;
}

export function assertPromisedAmount(next: PromisedAmounts): void {
  const approval = next.status === WarrantyClaimStatus.APPROVED;
  if (
    next.approved &&
    !isPromisedAmountPossible(next.claimed, next.approved, approval)
  ) {
    throw new UnprocessableEntityException({
      code: WARRANTY_CLAIM_ERROR_CODES.APPROVED_AMOUNT_INVALID,
      message:
        'The promised amount must be above zero and at most the claimed amount.',
    });
  }
}

/**
 * The bearer to store. It belongs to an approval with a difference and is dropped with it. `requested`
 * is what the save asks for; undefined keeps the stored one.
 */
export function nextDifferenceBearer(
  next: PromisedAmounts & { approvedOutcome: boolean },
  requested: CostBearer | null | undefined,
  stored: CostBearer | null,
): CostBearer | null {
  if (requested && !DIFFERENCE_BEARERS[next.type].includes(requested)) {
    throw new UnprocessableEntityException({
      code: WARRANTY_CLAIM_ERROR_CODES.BEARER_INVALID,
      message: `${requested} cannot bear the difference of this claim.`,
    });
  }
  if (
    !next.approvedOutcome ||
    claimShortfall(next.claimed, next.approved) === null
  ) {
    return null;
  }
  return requested === undefined ? stored : requested;
}

/** A closed claim is read-only, so its difference needs a bearer before it closes. */
export function assertBearerForClosing(
  next: PromisedAmounts,
  bearer: CostBearer | null,
): void {
  if (!bearer && claimShortfall(next.claimed, next.approved) !== null) {
    throw new UnprocessableEntityException({
      code: WARRANTY_CLAIM_ERROR_CODES.BEARER_REQUIRED,
      message: 'Choose who bears the difference before closing the claim.',
    });
  }
}
