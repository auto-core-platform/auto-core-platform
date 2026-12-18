import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  LoanerBookingStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
  type Prisma,
} from '@prisma/client';
import { assertPersistedSiteId } from '../site/document-retarget.helpers.js';
import { appendWorkshopOrderCancelledDomainEvent } from './workshop-domain-event.helpers.js';
import { ORDER_WITH_INVOICE_RELATIONS } from './workshop-intake-query.helpers.js';
import { releaseActiveOrderReservations } from './workshop-intake-retarget.helpers.js';
import {
  assertActiveSiteMatch,
  type WorkshopIntakeServices,
} from './workshop-intake-update.helpers.js';
import type { WorkshopOrderWithRelations } from './workshop-order.helpers.js';
import { assertWorkshopTaskWriteRole } from './workshop-task-scope.js';

/** Only an order whose work has not started can be cancelled (AUT-1159). */
const CANCELLABLE_ORDER_STATUSES: readonly WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
];

function notCancellable(message: string): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_ORDER_NOT_CANCELLABLE',
    message,
  });
}

/** Started work, an invoice or an open loaner booking keep the order alive; the caller resolves them first. */
async function assertNothingStarted(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  const startedTask = await tx.workshopTask.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: { not: WorkshopTaskStatus.NOT_STARTED },
    },
    select: { id: true },
  });
  const laborEntry = await tx.laborEntry.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_task: { workshop_order_id: orderId },
    },
    select: { id: true },
  });
  if (startedTask || laborEntry) {
    throw notCancellable('Work on this order has already started.');
  }
  const invoice = await tx.invoice.findFirst({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: { id: true },
  });
  if (invoice) {
    throw notCancellable('This order already has an invoice.');
  }
  const loanerBooking = await tx.loanerBooking.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: {
        in: [LoanerBookingStatus.RESERVED, LoanerBookingStatus.HANDED_OVER],
      },
    },
    select: { id: true },
  });
  if (loanerBooking) {
    throw notCancellable(
      'Cancel or return the loaner booking of this order first.',
    );
  }
}

/**
 * Cancels a SCHEDULED or INTAKE order (not stock prep), releases its part reservations and writes
 * `workshop_order.cancelled.v1`, all in one transaction.
 * The status update runs first and holds the row lock, so a mechanic start that races it either
 * moves the order out of a cancellable status (this update matches nothing) or finds it CANCELLED.
 */
export async function executeCancelWorkshopOrder(
  services: WorkshopIntakeServices,
  id: string,
): Promise<WorkshopOrderWithRelations> {
  assertWorkshopTaskWriteRole(
    services.tenantContext,
    'Cancelling a workshop order',
  );

  const tenantId = await services.tenantContext.getTenantId();
  const activeSiteId = await services.siteContext.getSiteId();
  const authorizedSiteIds = await services.siteContext.listAuthorizedSiteIds();

  const existing = await services.prisma.workshopOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
    select: {
      status: true,
      site_id: true,
      purpose: true,
      staging_location_id: true,
    },
  });
  if (!existing) {
    throw new NotFoundException(`Workshop order ${id} not found`);
  }
  const persistedSiteId = assertPersistedSiteId(
    existing.site_id,
    'Workshop order site ownership is required',
  );
  assertActiveSiteMatch(false, persistedSiteId, activeSiteId, id);
  if (!CANCELLABLE_ORDER_STATUSES.includes(existing.status)) {
    throw notCancellable(
      'Only a scheduled or checked-in order can be cancelled.',
    );
  }
  // Stock prep holds its vehicle IN_PREP; only completing the prep releases it.
  if (existing.purpose === WorkshopOrderPurpose.STOCK_PREP) {
    throw notCancellable('A stock preparation order cannot be cancelled.');
  }

  return services.prisma.$transaction(async (tx) => {
    const updated = await tx.workshopOrder.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        site_id: persistedSiteId,
        status: existing.status,
      },
      data: {
        status: WorkshopOrderStatus.CANCELLED,
        reschedule_notice_from_start_at: null,
      },
    });
    if (updated.count === 0) {
      throw new ConflictException(
        'Workshop order changed concurrently. Please refresh.',
      );
    }
    await assertNothingStarted(tx, tenantId, id);
    // A cancelled order cannot edit its lines any more, so its reserved parts go back to stock here.
    await releaseActiveOrderReservations({
      tx,
      tenantId,
      orderId: id,
      returnLocationId: existing.staging_location_id,
      partsRequisitionService: services.partsRequisitionService,
    });
    await appendWorkshopOrderCancelledDomainEvent(
      tx,
      services.domainEventStore,
      {
        tenantId,
        siteId: persistedSiteId,
        orderId: id,
        fromStatus: existing.status,
      },
    );
    return tx.workshopOrder.findFirstOrThrow({
      where: { id, tenant_id: tenantId, site_id: persistedSiteId },
      include: ORDER_WITH_INVOICE_RELATIONS,
    });
  });
}
