import { ConflictException } from '@nestjs/common';
import { PartsReservationStatus, Prisma } from '@prisma/client';
import { syncLineItemStatusAfterRelease } from '../parts-requisition/parts-requisition-lifecycle.release.js';
import { lockReservationsForRelease } from '../purchase/purchase-lock.helpers.js';
import type { CancelWorkshopOrderIssuedReturnDto } from './dto/cancel-workshop-order.dto.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';
import {
  type IssuedReturn,
  type IssuedSlice,
  issuedPartNotReturnable,
  loadIssuedSlices,
  returnIssuedPartsToBins,
} from './workshop-part-issue-return.js';
import { writePartLineAudit } from './workshop-part-line-audit.js';

type OrderScope = { tenantId: string; siteId: string; orderId: string };

/** What the user decided: back to a bin, or (only issued before the cutover) it stays out. */
type NamedIssuedParts = {
  returns: IssuedReturn[];
  staying: IssuedSlice[];
};

const AUDIT_SOURCE = 'workshop-order-cancel-return';

function issuedPartsNotReturned(): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_ORDER_ISSUED_PARTS_NOT_RETURNED',
    message:
      'Parts of this order were issued. Name a return for each of them or bill the order.',
  });
}

/** Locks what the return and the release touch, then reads the issued slices. The caller holds all task locks. */
export async function lockAndReadIssuedParts(
  tx: Prisma.TransactionClient,
  { tenantId, siteId, orderId }: OrderScope,
): Promise<IssuedSlice[]> {
  const ofOrder = {
    workshop_task_line_item: { workshop_task: { workshop_order_id: orderId } },
  };
  const slices = await tx.partsReservation.findMany({
    where: {
      ...ofOrder,
      tenant_id: tenantId,
      OR: [
        {
          status: {
            in: [
              PartsReservationStatus.OPEN,
              PartsReservationStatus.ORDERED,
              PartsReservationStatus.STAGED,
            ],
          },
        },
        { quantity_consumed: { gt: 0 } },
      ],
    },
    select: {
      id: true,
      workshop_task_line_item_id: true,
      workshop_task_line_item: { select: { workshop_task_id: true } },
    },
  });
  await lockReservationsForRelease(tx, tenantId, slices);
  return loadIssuedSlices(tx, { tenantId, siteId, where: ofOrder });
}

/** The request has to name exactly the issued slices, with the quantity the user saw. */
export function assertIssuedPartsNamed(
  slices: IssuedSlice[],
  named: CancelWorkshopOrderIssuedReturnDto[],
): NamedIssuedParts {
  if (slices.some((slice) => slice.issueSource === 'MISSING')) {
    throw issuedPartNotReturnable();
  }
  const namedById = new Map(named.map((entry) => [entry.reservationId, entry]));
  if (named.length !== slices.length) throw issuedPartsNotReturned();
  const result: NamedIssuedParts = { returns: [], staying: [] };
  for (const slice of slices) {
    const entry = namedById.get(slice.id);
    if (!entry || !isChoiceAllowed(slice, entry)) {
      throw issuedPartsNotReturned();
    }
    if (entry.locationId) {
      result.returns.push({
        reservationId: slice.id,
        quantity: slice.quantity_consumed,
        locationId: entry.locationId,
      });
    } else {
      result.staying.push(slice);
    }
  }
  return result;
}

function isChoiceAllowed(
  slice: IssuedSlice,
  entry: CancelWorkshopOrderIssuedReturnDto,
): boolean {
  if (!slice.quantity_consumed.equals(entry.quantity)) return false;
  if (entry.staysIssued) {
    return !entry.locationId && slice.issueSource === 'BEFORE_CUTOVER';
  }
  return Boolean(entry.locationId);
}

/** Books the named parts back and brings their lines in step. Parts that stay issued only get an audit row. */
export async function returnIssuedPartsOfOrder(
  tx: Prisma.TransactionClient,
  params: Omit<OrderScope, 'orderId'> &
    Pick<WorkshopIntakeServices, 'ledger' | 'valuation'> & {
      slices: IssuedSlice[];
      named: NamedIssuedParts;
    },
): Promise<void> {
  const { tenantId, siteId, ledger, valuation, slices, named } = params;
  const lines = await returnIssuedPartsToBins(tx, {
    tenantId,
    siteId,
    ledger,
    valuation,
    returns: named.returns,
  });
  for (const line of lines) {
    await syncLineItemStatusAfterRelease(
      tx,
      tenantId,
      line.lineId,
      line.taskId,
    );
    await writePartLineAudit(tx, {
      tenantId,
      lineId: line.lineId,
      label: line.label,
      source: AUDIT_SOURCE,
      before: { quantity_consumed: issuedOnLine(slices, line.lineId) },
      after: {
        returned: line.returned.toNumber(),
        return_location_ids: line.locationIds,
      },
    });
  }
  for (const slice of named.staying) {
    const line = slice.workshop_task_line_item;
    await writePartLineAudit(tx, {
      tenantId,
      lineId: line.id,
      label: line.description,
      source: AUDIT_SOURCE,
      before: { quantity_consumed: issuedOnLine(slices, line.id) },
      after: { stays_issued: slice.quantity_consumed.toNumber() },
    });
  }
}

function issuedOnLine(slices: IssuedSlice[], lineId: string): number {
  return slices
    .filter((slice) => slice.workshop_task_line_item.id === lineId)
    .reduce(
      (sum, slice) => sum.add(slice.quantity_consumed),
      new Prisma.Decimal(0),
    )
    .toNumber();
}
