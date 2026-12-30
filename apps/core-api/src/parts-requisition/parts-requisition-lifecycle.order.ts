import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { lockPurchaseOrderHeader } from '../purchase/purchase-lock.helpers.js';
import type { PurchaseOrderWithRelations } from '../purchase/purchase.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import type { OrderRequisitionShortagesDto } from './dto/order-requisition-shortages.dto.js';
import {
  assertSelectionsFit,
  toRequisitionSelection,
} from './parts-requisition-lifecycle.already-ordered.js';
import { executeCreateRequisitionSheet } from './parts-requisition-lifecycle.create.js';
import {
  lockRequisitionLines,
  lockRequisitionReservations,
  lockRequisitionTasks,
} from './parts-requisition-lifecycle.locking.js';
import { executeCreatePurchaseOrderForRequisition } from './parts-requisition-lifecycle.purchase-order.js';
import {
  findReservationsOfLines,
  findRequisitionCandidateLines,
} from './parts-requisition-lifecycle.queries.js';
import { groupReservationsByLine } from './parts-requisition-lifecycle.validation.js';

type OrderItem = OrderRequisitionShortagesDto['items'][number];

/**
 * Splits the selection by vehicle make. Tasks, lines, the site and the lines' reservations are locked for all makes
 * first, in one global order.
 */
async function groupItemsByMake(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  items: readonly OrderItem[],
): Promise<Map<number | null, OrderItem[]>> {
  const lines = await findRequisitionCandidateLines(
    tx,
    tenantId,
    siteId,
    items.map((item) => item.workshopTaskLineItemId),
  );
  if (lines.length !== items.length) {
    throw new UnprocessableEntityException(
      'One or more workshop part lines are not available in the active site.',
    );
  }
  await lockRequisitionTasks(
    tx,
    tenantId,
    lines.map((line) => line.workshop_task_id),
  );
  await lockRequisitionLines(
    tx,
    tenantId,
    lines.map((line) => line.id),
  );

  // Sending a draft locks the site, then the reservations on it.
  await lockSitesAndAssertActive(tx, tenantId, [siteId], 'FOR NO KEY UPDATE');
  const reservations = await findReservationsOfLines(
    tx,
    tenantId,
    lines.map((line) => line.id),
  );
  await lockRequisitionReservations(
    tx,
    tenantId,
    reservations.map((reservation) => reservation.id),
  );

  // Checked across all makes before any sheet, so a refusal names every part already ordered (AUT-2784).
  const reservationsByLine = groupReservationsByLine(reservations);
  const lineById = new Map(lines.map((line) => [line.id, line]));
  await assertSelectionsFit(
    tx,
    tenantId,
    items.map((item) =>
      toRequisitionSelection(
        lineById.get(item.workshopTaskLineItemId)!,
        reservationsByLine.get(item.workshopTaskLineItemId) ?? [],
        item.quantity,
      ),
    ),
  );

  const makeByLine = new Map(
    lines.map((line) => [
      line.id,
      line.workshop_task.workshop_order.vehicle.make_brand_id ?? null,
    ]),
  );
  const groups = new Map<number | null, OrderItem[]>();
  for (const item of items) {
    const make = makeByLine.get(item.workshopTaskLineItemId) ?? null;
    groups.set(make, [...(groups.get(make) ?? []), item]);
  }
  return groups;
}

/**
 * Raises one requisition sheet per vehicle make and orders all of them on ONE purchase order (AUT-2781),
 * in the caller's transaction (AUT-2758): a rejected order rolls the sheets back.
 */
export async function executeOrderShortages(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  dto: OrderRequisitionShortagesDto,
): Promise<PurchaseOrderWithRelations> {
  const groups = await groupItemsByMake(tx, tenantId, siteId, dto.items);
  // The site and the reservations are locked already, as when this draft is sent, deleted or changed (AUT-2781).
  if (dto.purchaseOrderId) {
    await lockPurchaseOrderHeader(tx, tenantId, dto.purchaseOrderId);
  }
  const unitCostByLine = new Map(
    dto.items.map((item) => [item.workshopTaskLineItemId, item.unitCost]),
  );

  const sheets = [];
  for (const [makeBrandId, items] of groups) {
    sheets.push(
      await executeCreateRequisitionSheet(tx, tenantId, siteId, {
        vehicleMakeBrandId: makeBrandId ?? undefined,
        items: items.map(({ workshopTaskLineItemId, quantity }) => ({
          workshopTaskLineItemId,
          quantity,
        })),
      }),
    );
  }

  return executeCreatePurchaseOrderForRequisition(
    tx,
    tenantId,
    siteId,
    sheets.map((sheet) => sheet.id),
    {
      vendorId: dto.vendorId,
      purchaseOrderId: dto.purchaseOrderId,
      confirmOtherBrands: dto.confirmOtherBrands,
      items: sheets.flatMap((sheet) =>
        sheet.lines.map((line) => ({
          reservationId: line.reservationId,
          unitCost: unitCostByLine.get(line.workshopTaskLineItemId) ?? 0,
        })),
      ),
    },
  );
}
