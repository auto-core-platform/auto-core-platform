import { UnprocessableEntityException } from '@nestjs/common';
import {
  ImportEntityType,
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  StockAdjustmentReason,
  TransactionType,
} from '@prisma/client';
import { REPLACED_PREFIX } from '../import/open-workshop-order-import.types.js';
import { resolveAutomaticUnitCost } from '../inventory/automatic-unit-cost.js';
import type { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import type { LedgerService } from '../inventory/ledger.service.js';
import { lockRequisitionReservations } from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import { assertReturnBinAvailable } from '../parts-requisition/parts-requisition-lifecycle.release.js';
import { changedDuringReturn } from './workshop-part-issue-errors.js';

type ReturnImportedIssueParams = {
  tenantId: string;
  siteId: string;
  lineItemId: string;
  returnLocationId: string | null;
  /** Less than the issued quantity leaves the rest issued (AUT-4827). Default: all of it. */
  quantity?: Prisma.Decimal;
  ledger: LedgerService;
  valuation: Pick<InventoryValuationService, 'resolveLastEk'>;
};

/**
 * Issued before the cutover (AUT-631): the import wrote the slice, and no ledger row ever issued its stock. Only the
 * return of a part of it books an ADJUSTMENT on the slice (AUT-4827).
 */
export async function findImportedIssue(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  lineItemId: string,
) {
  // site-scope-exempt: the line is scoped to the site; a booking of any site must rule the slice out (AUT-631)
  const slice = await tx.partsReservation.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: lineItemId,
      workshop_task_line_item: {
        workshop_task: { workshop_order: { site_id: siteId } },
      },
      kind: PartsReservationKind.ON_HAND,
      status: PartsReservationStatus.FULFILLED,
      quantity_consumed: { gt: 0 },
      inventory_transactions: {
        none: { type: { not: TransactionType.ADJUSTMENT } },
      },
    },
    select: {
      id: true,
      quantity_consumed: true,
      workshop_task_line_item: { select: { catalog_item_id: true } },
    },
  });
  // Only the import issues without a booking; anything else without one must not turn into stock.
  const imported =
    slice &&
    (await tx.externalIdMapping.findFirst({
      where: {
        tenant_id: tenantId,
        entity_type: ImportEntityType.OPEN_WORKSHOP_ORDER,
        entity_id: lineItemId,
        // The line of a replaced order was imported again; the issue belongs to the new line.
        NOT: { external_id: { startsWith: REPLACED_PREFIX } },
      },
      select: { id: true },
    }));
  return imported ? slice : null;
}

/**
 * Takes back a part that was issued before the cutover. There is no booking to reverse and the opening stock was
 * counted without the part, so exactly the returned quantity is received into the bin it is put back in. Returns the
 * quantity, or null when the line has no such issue.
 */
export async function returnImportedIssue(
  tx: Prisma.TransactionClient,
  params: ReturnImportedIssueParams,
): Promise<Prisma.Decimal | null> {
  const { tenantId, siteId, lineItemId, returnLocationId } = params;
  const slice = await findImportedIssue(tx, tenantId, siteId, lineItemId);
  const itemId = slice?.workshop_task_line_item.catalog_item_id;
  if (!slice || !itemId) return null;
  if (!returnLocationId) {
    throw new UnprocessableEntityException({
      code: 'WORKSHOP_PARTS_RETURN_LOCATION_REQUIRED',
      message:
        'returnLocationId is required: the part was issued before the cutover and goes back into a bin.',
    });
  }
  await assertReturnBinAvailable(tx, tenantId, siteId, returnLocationId);
  await lockRequisitionReservations(tx, tenantId, [slice.id]);
  const quantity = params.quantity ?? slice.quantity_consumed;
  const consumed = slice.quantity_consumed.sub(quantity);
  if (consumed.isNegative()) throw changedDuringReturn();
  const site = await tx.site.findFirstOrThrow({
    where: { tenant_id: tenantId, id: siteId },
    select: { legal_entity_id: true },
  });
  const { unitCost, valueSource } = site.legal_entity_id
    ? await resolveAutomaticUnitCost(
        tx,
        params.valuation,
        tenantId,
        site.legal_entity_id,
        itemId,
      )
    : { unitCost: null, valueSource: null };
  await params.ledger.recordTransactions(
    [
      {
        itemId,
        locationId: returnLocationId,
        quantity,
        type: TransactionType.ADJUSTMENT,
        referenceId: `WO-UNDO-${lineItemId}-${slice.id}`,
        reason: StockAdjustmentReason.OTHER,
        note: 'Vor der Übernahme entnommenes Teil zurück ins Lager',
        costBasis: unitCost,
        valueSource,
        partsReservationId: slice.id,
      },
    ],
    tx,
  );
  const { count } = await tx.partsReservation.updateMany({
    where: {
      tenant_id: tenantId,
      id: slice.id,
      quantity_consumed: slice.quantity_consumed,
    },
    data: {
      quantity_consumed: consumed,
      quantity_returned: { increment: quantity },
      ...(consumed.isZero()
        ? { status: PartsReservationStatus.CANCELLED }
        : {}),
    },
  });
  if (count !== 1) throw changedDuringReturn();
  return quantity;
}
