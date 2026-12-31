import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  LoanerBookingStatus,
  PartsReservationStatus,
  Prisma,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { findActorUserId } from '../loaner-vehicles/loaner-actor.helpers.js';
import type { OnlineBookingEmailResult } from '../online-booking/online-booking-notification.service.js';
import { dropDetachedDraftLines } from '../purchase/part-cancellation/part-cancellation.draft-lines.js';
import { assertPersistedSiteId } from '../site/document-retarget.helpers.js';
import { releaseNoticesForCancelledOrder } from '../vehicle/vehicle-notice-order-completion.js';
import type {
  CancelWorkshopOrderDto,
  CancelWorkshopOrderPreviewItemDto,
  CancelWorkshopOrderPreviewResponseDto,
} from './dto/cancel-workshop-order.dto.js';
import {
  assertIssuedPartsNamed,
  lockAndReadIssuedParts,
  returnIssuedPartsOfOrder,
} from './workshop-order-cancel-issued.js';
import {
  captureCancelSnapshot,
  loadCancelLosses,
} from './workshop-order-cancel-snapshot.js';
import {
  findSentEstimateVersionIds,
  withdrawOpenEstimatesInTx,
} from './workshop-estimate-order-closed.js';
import { appendWorkshopOrderCancelledDomainEvent } from './workshop-domain-event.helpers.js';
import { ORDER_WITH_INVOICE_RELATIONS } from './workshop-intake-query.helpers.js';
import { releaseActiveOrderReservations } from './workshop-intake-retarget.helpers.js';
import {
  assertActiveSiteMatch,
  type WorkshopIntakeServices,
} from './workshop-intake-update.helpers.js';
import type { WorkshopOrderWithRelations } from './workshop-order.helpers.js';
import { loadIssuedSlices } from './workshop-part-issue-return.js';
import { resolveStagedReturnPreview } from './workshop-parts-return-location.helpers.js';
import { loadAbortTimeFacts } from './workshop-order-abort.time.js';
import {
  findCancelNoticeRecipient,
  queueCancelNoticeInTx,
} from './workshop-order-cancel-notice.js';
import { lockAllTasksOfOrder } from './workshop-order-tasks-lock.js';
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

/** AUT-3202: the refusal names the way out. */
function workStarted(): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_ORDER_WORK_STARTED',
    message: 'Work on this order has already started. Stop the work instead.',
  });
}

/** A task past "not started" or any clocked time. */
export async function hasStartedWork(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<boolean> {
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
  return Boolean(startedTask || laborEntry);
}

/** Started work, an invoice or an open loaner booking keep the order alive; the caller resolves them first. */
async function assertNothingStarted(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  if (await hasStartedWork(tx, tenantId, orderId)) {
    throw workStarted();
  }
  await assertNoInvoiceOrOpenLoaner(tx, tenantId, orderId);
}

/** Cancelling and stopping work both need these resolved first. */
export async function assertNoInvoiceOrOpenLoaner(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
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

export async function loadActiveSiteOrderForCancel(
  services: WorkshopIntakeServices,
  id: string,
): Promise<{
  tenantId: string;
  persistedSiteId: string;
  existing: {
    status: WorkshopOrderStatus;
    site_id: string | null;
    purpose: WorkshopOrderPurpose;
    staging_location_id: string | null;
    scheduled_start_at: Date | null;
    reschedule_notice_from_start_at: Date | null;
    bay: { name: string } | null;
    cancel_round: number;
  };
}> {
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
      scheduled_start_at: true,
      reschedule_notice_from_start_at: true,
      bay: { select: { name: true } },
      cancel_round: true,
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
  return { tenantId, persistedSiteId, existing };
}

type PreviewSlice = {
  id: string;
  location_id: string | null;
  workshop_task_line_item: {
    id: string;
    item_no: string | null;
    description: string;
    catalog_item_id: string | null;
    catalog_item: { unit: string | null } | null;
  };
};

/** The slices as the dialog lists them, each with the bin it would go back into. */
async function toPreviewItems<T extends PreviewSlice>(
  services: WorkshopIntakeServices,
  scope: { tenantId: string; siteId: string },
  slices: T[],
  quantityOf: (slice: T) => Prisma.Decimal,
): Promise<CancelWorkshopOrderPreviewItemDto[]> {
  const items: CancelWorkshopOrderPreviewItemDto[] = [];
  for (const slice of slices) {
    const line = slice.workshop_task_line_item;
    const resolution = await resolveStagedReturnPreview({
      db: services.prisma,
      ...scope,
      catalogItemId: line.catalog_item_id,
      originLocationId: slice.location_id,
      defaultLocations: services.defaultLocations,
    });
    items.push({
      reservationId: slice.id,
      lineItemId: line.id,
      itemNo: line.item_no,
      description: line.description,
      quantity: new Prisma.Decimal(quantityOf(slice)).toNumber(),
      unit: line.catalog_item?.unit ?? null,
      ...resolution,
    });
  }
  return items;
}

export async function executeGetCancelPreview(
  services: WorkshopIntakeServices,
  id: string,
): Promise<CancelWorkshopOrderPreviewResponseDto> {
  const { tenantId, persistedSiteId, existing } =
    await loadActiveSiteOrderForCancel(services, id);

  const reservations = await services.prisma.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      quantity_staged: { gt: 0 },
      status: {
        in: [
          PartsReservationStatus.OPEN,
          PartsReservationStatus.ORDERED,
          PartsReservationStatus.STAGED,
        ],
      },
      workshop_task_line_item: {
        workshop_task: { workshop_order_id: id },
      },
    },
    select: {
      id: true,
      quantity_staged: true,
      location_id: true,
      workshop_task_line_item: {
        select: {
          id: true,
          item_no: true,
          description: true,
          catalog_item_id: true,
          catalog_item: { select: { unit: true } },
        },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  const scope = { tenantId, siteId: persistedSiteId };
  const stagedParts = await toPreviewItems(
    services,
    scope,
    reservations,
    (slice) => slice.quantity_staged,
  );
  const issuedSlices = await loadIssuedSlices(services.prisma, {
    ...scope,
    where: {
      workshop_task_line_item: { workshop_task: { workshop_order_id: id } },
    },
  });
  const issuedItems = await toPreviewItems(
    services,
    scope,
    issuedSlices,
    (slice) => slice.quantity_consumed,
  );

  const recipient = await findCancelNoticeRecipient(services.prisma, {
    tenantId,
    siteId: persistedSiteId,
    orderId: id,
  });

  return {
    ...(await loadCancelLosses(services.prisma, tenantId, id, existing)),
    stagedParts,
    issuedParts: issuedItems.map((item, index) => ({
      ...item,
      issueSource: issuedSlices[index].issueSource,
    })),
    customerNotice: recipient ? { email: recipient.email } : null,
    ...(await loadAbortTimeFacts(services.prisma, tenantId, id)),
  };
}

/**
 * Cancels a SCHEDULED or INTAKE order (not stock prep), returns its issued parts, releases its part reservations and
 * writes `workshop_order.cancelled.v1`, all in one transaction.
 * It locks the tasks first, as billing and goods receipts do: releasing the parts below needs them. The status update
 * comes next and holds the row lock, so a mechanic start that races it either
 * moves the order out of a cancellable status (this update matches nothing) or finds it CANCELLED.
 */
export async function executeCancelWorkshopOrder(
  services: WorkshopIntakeServices,
  id: string,
  // Internal callers (discarded or copied quotes) give no reason and cannot be taken back.
  dto?: Partial<CancelWorkshopOrderDto>,
): Promise<WorkshopOrderWithRelations> {
  const { tenantId, persistedSiteId, existing } =
    await loadActiveSiteOrderForCancel(services, id);
  if (existing.status === WorkshopOrderStatus.IN_PROGRESS) {
    throw workStarted();
  }
  if (!CANCELLABLE_ORDER_STATUSES.includes(existing.status)) {
    throw notCancellable(
      'Only a scheduled or checked-in order can be cancelled.',
    );
  }
  // Stock prep holds its vehicle IN_PREP; only completing the prep releases it.
  if (existing.purpose === WorkshopOrderPurpose.STOCK_PREP) {
    throw notCancellable('A stock preparation order cannot be cancelled.');
  }

  const returnLocationsByReservationId = new Map(
    (dto?.returnLocations ?? []).map((entry) => [
      entry.reservationId,
      entry.locationId,
    ]),
  );

  const sentEstimateVersionIds = await findSentEstimateVersionIds(
    services.prisma,
    tenantId,
    id,
  );

  const cancelledBy = await findActorUserId(
    services.prisma,
    services.tenantContext,
    tenantId,
  );

  let mail: OnlineBookingEmailResult | null = null;
  const cancelled = await services.prisma.$transaction(async (tx) => {
    await lockAllTasksOfOrder(tx, { tenantId, orderId: id });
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
        ...cancelRecordData(dto, cancelledBy),
      },
    });
    if (updated.count === 0) {
      throw new ConflictException(
        'Workshop order changed concurrently. Please refresh.',
      );
    }
    await assertNothingStarted(tx, tenantId, id);
    const orderScope = { tenantId, siteId: persistedSiteId, orderId: id };
    const issuedSlices = await lockAndReadIssuedParts(tx, orderScope);
    const named = assertIssuedPartsNamed(
      issuedSlices,
      dto?.issuedReturns ?? [],
    );
    // Read before anything is released.
    await storeCancelSnapshot(tx, dto, {
      ...orderScope,
      status: existing.status,
      rescheduleNoticeFrom: existing.reschedule_notice_from_start_at,
      withdrawnEstimates: sentEstimateVersionIds.length > 0,
      returnedReservationIds: named.returns.map((entry) => entry.reservationId),
    });
    // Before the release below, which moves only what is still staged or reserved.
    await returnIssuedPartsOfOrder(tx, {
      tenantId,
      siteId: persistedSiteId,
      ledger: services.ledger,
      valuation: services.valuation,
      slices: issuedSlices,
      named,
    });
    await releaseNoticesForCancelledOrder(tx, tenantId, id);
    // Counted before the release below resets the staged quantities.
    const stagedCount = await tx.partsReservation.count({
      where: {
        tenant_id: tenantId,
        quantity_staged: { gt: 0 },
        workshop_task_line_item: {
          workshop_task: { workshop_order_id: id },
        },
      },
    });
    await withdrawOpenEstimatesInTx(tx, {
      tenantId,
      orderId: id,
      sentBefore: sentEstimateVersionIds,
      signatures: services.estimateSignatures,
    });
    // A cancelled order cannot edit its lines any more, so its reserved parts go back to stock here.
    await releaseActiveOrderReservations({
      tx,
      tenantId,
      siteId: persistedSiteId,
      orderId: id,
      returnLocationId: dto?.returnLocationId ?? null,
      returnLocationsByReservationId,
      defaultLocations: services.defaultLocations,
      partsRequisitionService: services.partsRequisitionService,
    });
    await dropDetachedDraftLines(tx, tenantId, {
      workshop_task: { workshop_order_id: id },
    });
    // A filled box keeps its tote until the parts desk confirms it went back to stock (AUT-4079).
    if (existing.staging_location_id && stagedCount === 0) {
      await tx.workshopOrder.updateMany({
        where: { id, tenant_id: tenantId, site_id: persistedSiteId },
        data: { staging_location_id: null },
      });
    }
    await appendWorkshopOrderCancelledDomainEvent(
      tx,
      services.domainEventStore,
      {
        tenantId,
        siteId: persistedSiteId,
        orderId: id,
        fromStatus: existing.status,
        round: existing.cancel_round,
      },
    );
    // After the guarded status update: a second click never gets here, so there is one mail at most.
    if (dto?.notifyCustomer) {
      mail = await queueCancelNoticeInTx(
        tx,
        requireNotifications(services),
        {
          tenantId,
          siteId: persistedSiteId,
          orderId: id,
          statusBefore: existing.status,
        },
        dto.customerMessage,
        services.outbox && {
          outbox: services.outbox,
          actorUserId: cancelledBy,
        },
      );
    }
    return tx.workshopOrder.findFirstOrThrow({
      where: { id, tenant_id: tenantId, site_id: persistedSiteId },
      include: ORDER_WITH_INVOICE_RELATIONS,
    });
  });
  if (mail) {
    await requireNotifications(services).wakeUp(mail, tenantId);
  }
  return cancelled;
}

function cancelRecordData(
  dto: Partial<CancelWorkshopOrderDto> | undefined,
  cancelledBy: string | null,
) {
  return {
    cancelled_at: new Date(),
    cancelled_by: cancelledBy,
    cancel_reason: dto?.reason ?? null,
    cancel_note: dto?.note?.trim() || null,
  };
}

/** Only a cancellation by a person, which names a reason, can be taken back (AUT-4028). */
async function storeCancelSnapshot(
  tx: Prisma.TransactionClient,
  dto: Partial<CancelWorkshopOrderDto> | undefined,
  order: Omit<
    Parameters<typeof captureCancelSnapshot>[1],
    'customerNotified'
  > & {
    siteId: string;
  },
): Promise<void> {
  if (!dto?.reason) return;
  const { siteId, ...input } = order;
  const snapshot = await captureCancelSnapshot(tx, {
    ...input,
    customerNotified: dto.notifyCustomer === true,
  });
  await tx.workshopOrder.updateMany({
    where: { id: input.orderId, tenant_id: input.tenantId, site_id: siteId },
    data: { cancel_snapshot: snapshot },
  });
}

function requireNotifications(
  services: WorkshopIntakeServices,
): NonNullable<WorkshopIntakeServices['bookingNotifications']> {
  if (!services.bookingNotifications) {
    throw new Error('Cancel notice needs the online booking notifications');
  }
  return services.bookingNotifications;
}
