import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CostBearer,
  Prisma,
  WarrantyClaimStatus,
  WorkshopLineItemType,
} from '@prisma/client';
import type { UpdateWarrantyClaimDto } from './dto/warranty-claim.dto.js';
import {
  WARRANTY_DATA_INVALID,
  normalizeWarrantyData,
} from './warranty-claim.data.js';
import {
  assertBearerForClosing,
  assertPromisedAmount,
  nextDifferenceBearer,
  type PromisedAmounts,
} from './warranty-claim.partial.js';
import {
  WARRANTY_CLAIM_ERROR_CODES,
  isWarrantyClaimContentEditable,
} from './warranty-claim.rules.js';
import type { WarrantyClaimRow } from './warranty-claim.mapper.js';
import { loadBrandConfig } from './warranty-context.loader.js';

export function sortedClaimData(data: unknown): string {
  return JSON.stringify(
    Object.entries((data ?? {}) as Record<string, unknown>)
      .filter(([, value]) => String(value).trim() !== '')
      .map(([key, value]) => [key, String(value).trim()])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

function changed(next: string | null | undefined, current: string | null) {
  return next !== undefined && next !== current;
}

function decimalOr(
  value: number | null | undefined,
  current: Prisma.Decimal | null,
): Prisma.Decimal | null {
  if (value === undefined) return current;
  return value === null ? null : new Prisma.Decimal(value);
}

function sameAmount(a: Prisma.Decimal | null, b: Prisma.Decimal | null) {
  return (a?.toFixed(2) ?? null) === (b?.toFixed(2) ?? null);
}

/** The values the promised amount is judged by, as they are after this save. */
function promisedAmountsAfter(
  current: WarrantyClaimRow,
  dto: UpdateWarrantyClaimDto,
): PromisedAmounts {
  return {
    type: dto.type ?? current.type,
    status: dto.status ?? current.status,
    claimed: decimalOr(dto.claimedAmountNet, current.claimed_amount_net),
    approved: decimalOr(dto.approvedAmountNet, current.approved_amount_net),
  };
}

/** Stored rows are only checked when this save touches an amount or approves the claim. */
function touchesPromisedAmount(
  current: WarrantyClaimRow,
  next: PromisedAmounts,
): boolean {
  if (!sameAmount(next.approved, current.approved_amount_net)) return true;
  if (current.status !== next.status) {
    if (next.status === WarrantyClaimStatus.APPROVED) return true;
  }
  return (
    isWarrantyClaimContentEditable(current.status) &&
    !sameAmount(next.claimed, current.claimed_amount_net)
  );
}

/** An approved claim, also once closed, keeps a bearer. Closing it needs one. */
function bearerAfter(
  current: WarrantyClaimRow,
  next: PromisedAmounts,
  requested: UpdateWarrantyClaimDto['differenceBearer'],
): CostBearer | null {
  const closingApproved =
    next.status === WarrantyClaimStatus.CLOSED &&
    current.decision_outcome === WarrantyClaimStatus.APPROVED;
  const bearer = nextDifferenceBearer(
    {
      ...next,
      approvedOutcome:
        next.status === WarrantyClaimStatus.APPROVED || closingApproved,
    },
    requested,
    current.difference_bearer,
  );
  if (closingApproved && current.status === WarrantyClaimStatus.APPROVED) {
    assertBearerForClosing(next, bearer);
  }
  return bearer;
}

/** AUT-4229: the promised amount and who bears the difference, as far as this save changes them. */
function promisedAmountData(
  current: WarrantyClaimRow,
  dto: UpdateWarrantyClaimDto,
): Prisma.WarrantyClaimUpdateManyMutationInput {
  const next = promisedAmountsAfter(current, dto);
  if (touchesPromisedAmount(current, next)) assertPromisedAmount(next);
  const bearer = bearerAfter(current, next, dto.differenceBearer);
  const data: Prisma.WarrantyClaimUpdateManyMutationInput = {};
  if (!sameAmount(next.approved, current.approved_amount_net)) {
    data.approved_amount_net = next.approved;
  }
  if (bearer !== (current.difference_bearer ?? null)) {
    data.difference_bearer = bearer;
  }
  const frozen = current.status === WarrantyClaimStatus.CLOSED;
  if (frozen && Object.keys(data).length > 0) {
    throw new ConflictException({
      code: WARRANTY_CLAIM_ERROR_CODES.CLOSED,
      message: 'A closed warranty claim is read-only.',
    });
  }
  return data;
}

export interface NextClaimFields {
  /** Lines or brand values changed, which only a draft allows. */
  contentChanged: boolean;
  /** The columns to write; checked against the brand setting. */
  data: Prisma.WarrantyClaimUpdateManyMutationInput;
}

/** AUT-4583: what a save changes in the brand fields of a claim, and the values to store. */
export async function nextClaimFields(
  tx: Prisma.TransactionClient,
  { tenantId, siteId }: { tenantId: string; siteId: string },
  current: WarrantyClaimRow & { workshop_order_id: string },
  dto: UpdateWarrantyClaimDto,
  linesChanged: boolean,
): Promise<NextClaimFields> {
  const data: Prisma.WarrantyClaimUpdateManyMutationInput = {};
  const dataChanged =
    dto.data !== undefined &&
    sortedClaimData(dto.data) !== sortedClaimData(current.claim_data);
  // A submitted claim is locked anyway, so its values are not checked against today's setting.
  if (dataChanged && isWarrantyClaimContentEditable(current.status)) {
    const order = await tx.workshopOrder.findFirst({
      where: {
        id: current.workshop_order_id,
        tenant_id: tenantId,
        site_id: siteId,
      },
      select: { vehicle: { select: { make_brand_id: true } } },
    });
    const config = await loadBrandConfig(
      tx,
      tenantId,
      order?.vehicle?.make_brand_id,
    );
    data.claim_data = normalizeWarrantyData(dto.data ?? {}, config);
  }
  Object.assign(data, promisedAmountData(current, dto));
  return {
    contentChanged:
      linesChanged ||
      dataChanged ||
      changed(dto.causingPartLineItemId, current.causing_part_line_item_id) ||
      changed(dto.mainLabourLineItemId, current.main_labour_line_item_id),
    data,
  };
}

const CASE_LINES = [
  {
    dtoKey: 'causingPartLineItemId',
    column: 'causing_part_line_item_id',
    type: WorkshopLineItemType.PART,
  },
  {
    dtoKey: 'mainLabourLineItemId',
    column: 'main_labour_line_item_id',
    type: WorkshopLineItemType.LABOR,
  },
] as const;

/**
 * Writes the brand fields after the lines are in place. The causing part and the main labour line must
 * be lines of this claim; one that left the claim is cleared.
 */
export async function syncDamageCaseLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  claimId: string,
  dto: UpdateWarrantyClaimDto,
  data: Prisma.WarrantyClaimUpdateManyMutationInput,
): Promise<void> {
  const lines = await tx.warrantyClaimLine.findMany({
    where: { tenant_id: tenantId, warranty_claim_id: claimId },
    select: { workshop_task_line_item_id: true, line_type: true },
  });
  const claim = await tx.warrantyClaim.findFirstOrThrow({
    where: { id: claimId, tenant_id: tenantId },
    select: {
      causing_part_line_item_id: true,
      main_labour_line_item_id: true,
    },
  });
  const write = { ...data };
  for (const { dtoKey, column, type } of CASE_LINES) {
    const requested = dto[dtoKey];
    const id = requested === undefined ? claim[column] : requested;
    const fits = lines.some(
      (line) =>
        line.workshop_task_line_item_id === id && line.line_type === type,
    );
    if (id && !fits && requested) {
      throw new UnprocessableEntityException({
        code: WARRANTY_DATA_INVALID,
        message: 'Pick a line of this claim with the right type.',
        field: dtoKey,
      });
    }
    const value = fits ? id : null;
    if (value !== claim[column]) write[column] = value;
  }
  if (Object.keys(write).length === 0) return;
  await tx.warrantyClaim.updateMany({
    where: { id: claimId, tenant_id: tenantId },
    data: write,
  });
}
