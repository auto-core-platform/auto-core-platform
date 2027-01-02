import type { VehicleDocumentService } from '../vehicle-document/vehicle-document.service.js';
import {
  checkWorkshopCreditAcknowledged,
  CREDIT_LIMIT_OPEN_STATUSES,
} from './workshop-credit-limit.js';
import { checkPayerBlock } from './workshop-payer-block.helpers.js';
import type { OnlineBookingNotificationService } from '../online-booking/online-booking-notification.service.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { WorkshopOrderStatus, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import type { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import type { LedgerService } from '../inventory/ledger.service.js';
import type { PartsRequisitionService } from '../parts-requisition/parts-requisition.service.js';
import {
  dropPrintedRepairOrders,
  payerUpdateData,
} from './workshop-order-payer.helpers.js';
import type { WorkshopScheduleService } from './workshop-schedule.service.js';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import type { RequestContextService } from '../common/services/request-context.service.js';
import type { UpdateWorkshopOrderDto } from './dto/update-workshop-order.dto.js';
import {
  assertOrderEditable,
  type WorkshopOrderWithRelations,
} from './workshop-order.helpers.js';
import { assertPersistedSiteId } from '../site/document-retarget.helpers.js';
import { ORDER_WITH_INVOICE_RELATIONS } from './workshop-intake-query.helpers.js';
import { assertBillToCustomerInTenant } from '../customer/customer-bill-to.helpers.js';
import { executeUpdateOrderRetargeting } from './workshop-intake-retarget.helpers.js';
import {
  resolveRescheduleNoticeMarker,
  type RescheduleNoticeSubject,
} from './workshop-reschedule-notice.helpers.js';
import { assertAssignableBoardResources } from './workshop-board-assign.helpers.js';
import { assertServiceAdvisor } from './workshop-service-advisor.js';
import { planBringTime, type BringExisting } from './workshop-bring-plan.js';
import {
  assertHandoverConfirmed,
  findRunningBoardWork,
} from './workshop-board-handover.helpers.js';
import { appendWorkshopOrderRescheduledIfMoved } from './workshop-domain-event.helpers.js';
import {
  assertScheduleUnchanged,
  expectedScheduleWhere,
} from './workshop-schedule-expected.helpers.js';
import {
  assertOrderFieldsNotStale,
  expectedFieldsWhere,
} from './workshop-order-field-conflict.helpers.js';
import {
  executeIntakeValuesUpdate,
  hasIntakeValueFields,
} from './workshop-intake-values.helpers.js';
import {
  executePartyChange,
  hasPartyFields,
} from './workshop-order-party-change.helpers.js';

export type PositionPlanIntakeHooks = {
  fulfillDeferredReservationsOnIntake(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
  ): Promise<void>;
  tryReservePartLine?(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    line: { id: string; catalogItemId: string; quantity: Prisma.Decimal },
  ): Promise<boolean>;
};

import type { WorkshopEstimateSignatureService } from './workshop-estimate-signature.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import type { DefaultLocationsLookup } from './workshop-parts-return-location.helpers.js';
import { orderPayerOf } from '../invoices/payer/order-payer.js';
import {
  customFieldsSeparateError,
  mergeOrderCustomFields,
  requireOrderCustomFields,
  type OrderCustomFields,
} from './workshop-order-custom-fields.js';

export interface WorkshopIntakeServices {
  prisma: PrismaService;
  tenantContext: TenantContextService;
  siteContext: SiteContextService;
  scheduleService: WorkshopScheduleService;
  partsRequisitionService: Pick<PartsRequisitionService, 'releaseReservation'>;
  domainEventStore: DomainEventStoreService;
  requestContext: RequestContextService;
  ledger: LedgerService;
  valuation: Pick<InventoryValuationService, 'resolveLastEk'>;
  positionPlan?: PositionPlanIntakeHooks;
  auditService?: AuditService;
  vehicleDocuments?: Pick<VehicleDocumentService, 'withFilesMoved'>;
  defaultLocations?: DefaultLocationsLookup;
  estimateSignatures?: Pick<
    WorkshopEstimateSignatureService,
    'cancelWithdrawnInTx'
  >;
  bookingNotifications?: Pick<
    OnlineBookingNotificationService,
    'enqueueCancelledInTx' | 'wakeUp'
  >;
  outbox?: Pick<NotificationOutboxService, 'enqueueInTx'>;
  customFields?: OrderCustomFields;
}

export interface ExecuteBasicOrderUpdateParams {
  prisma: PrismaService;
  tenantId: string;
  siteId: string;
  id: string;
  dto: UpdateWorkshopOrderDto;
  customFields?: OrderCustomFields;
  auditService?: AuditService;
}

export interface ExecuteRescheduleOrderParams {
  prisma: PrismaService;
  scheduleService: Pick<WorkshopScheduleService, 'rescheduleOrder'>;
  domainEventStore: DomainEventStoreService;
  tenantId: string;
  siteId: string;
  id: string;
  existing: {
    vehicle_id: string;
    bay_id: string | null;
    mechanic_id: string | null;
    scheduled_start_at: Date | null;
    scheduled_end_at: Date | null;
    status: WorkshopOrderStatus;
    car_with_customer_since?: Date | null;
  } & Pick<
    RescheduleNoticeSubject,
    'purpose' | 'customer_id' | 'reschedule_notice_from_start_at'
  > &
    Omit<BringExisting, 'scheduled_start_at'>;
  dto: UpdateWorkshopOrderDto;
}

function pickupPromisedData(dto: UpdateWorkshopOrderDto) {
  if (dto.pickupPromisedAt === undefined) return {};
  return {
    pickup_promised_at:
      dto.pickupPromisedAt === null ? null : new Date(dto.pickupPromisedAt),
  };
}

function basicOrderUpdateData(dto: UpdateWorkshopOrderDto) {
  return {
    reported_issue: dto.reportedIssue,
    priority: dto.priority,
    notes: dto.notes,
    workshop_note: dto.workshopNote,
    service_advisor_id: dto.serviceAdvisorId,
    ...pickupPromisedData(dto),
    ...payerUpdateData(dto),
  };
}

export function buildWorkshopOrderScheduleUpdateData(
  dto: UpdateWorkshopOrderDto,
  scheduleData: {
    bayId: string;
    mechanicId: string | null;
    start: Date;
    end: Date;
  },
  rescheduleNoticeFrom?: Date | null,
  bringColumns?: Awaited<ReturnType<typeof planBringTime>>,
): Prisma.WorkshopOrderUncheckedUpdateManyInput {
  return {
    ...bringColumns,
    reported_issue: dto.reportedIssue,
    priority: dto.priority,
    notes: dto.notes,
    workshop_note: dto.workshopNote,
    service_advisor_id: dto.serviceAdvisorId,
    ...pickupPromisedData(dto),
    ...payerUpdateData(dto),
    bay_id: scheduleData.bayId,
    mechanic_id: scheduleData.mechanicId,
    scheduled_start_at: scheduleData.start,
    scheduled_end_at: scheduleData.end,
    ...(rescheduleNoticeFrom !== undefined
      ? { reschedule_notice_from_start_at: rescheduleNoticeFrom }
      : {}),
  };
}

export async function executeRescheduleOrder(
  params: ExecuteRescheduleOrderParams,
) {
  const {
    prisma,
    scheduleService,
    domainEventStore,
    tenantId,
    siteId,
    id,
    existing,
    dto,
  } = params;
  return prisma.$transaction(async (tx) => {
    const seen = { tenantId, siteId, orderId: id, expected: dto };
    await assertScheduleUnchanged(tx, seen);
    const scheduleData = await scheduleService.rescheduleOrder(
      id,
      {
        vehicle_id: existing.vehicle_id,
        bay_id: existing.bay_id,
        mechanic_id: existing.mechanic_id,
        scheduled_start_at: existing.scheduled_start_at,
        scheduled_end_at: existing.scheduled_end_at,
        status: existing.status,
        car_with_customer_since: existing.car_with_customer_since,
      },
      dto,
      tx,
    );

    const bringColumns = await planBringTime({
      tx,
      tenantId,
      siteId,
      orderId: id,
      purpose: existing.purpose,
      start: scheduleData.start,
      existing,
      request: dto,
    });

    const updateResult = await tx.workshopOrder.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        ...expectedScheduleWhere(dto),
        ...expectedFieldsWhere(dto),
      },
      data: buildWorkshopOrderScheduleUpdateData(
        dto,
        scheduleData,
        resolveRescheduleNoticeMarker(
          existing,
          scheduleData.start,
          'bring_at' in bringColumns
            ? bringColumns.bring_at
            : existing.bring_at,
        ),
        bringColumns,
      ),
    });
    if (updateResult.count === 0) {
      await assertScheduleUnchanged(tx, seen);
      await assertOrderFieldsNotStale(tx, { id, tenantId, siteId }, dto);
      throw new NotFoundException(`Workshop order ${id} not found`);
    }
    if (dto.billToCustomerId !== undefined) {
      await dropPrintedRepairOrders(tx, tenantId, id);
    }

    await appendWorkshopOrderRescheduledIfMoved(tx, domainEventStore, {
      tenantId,
      siteId,
      orderId: id,
      previous: {
        bayId: existing.bay_id,
        startAt: existing.scheduled_start_at,
        endAt: existing.scheduled_end_at,
      },
      current: {
        bayId: scheduleData.bayId,
        startAt: scheduleData.start,
        endAt: scheduleData.end,
      },
    });

    return tx.workshopOrder.findFirstOrThrow({
      where: { id, tenant_id: tenantId, site_id: siteId },
      include: ORDER_WITH_INVOICE_RELATIONS,
    });
  });
}

/** Only the mechanic changes on an INTAKE order without a window: no bay, start or end is needed (AUT-2507). */
export function isUnscheduledMechanicChange(
  existing: {
    status: WorkshopOrderStatus;
    scheduled_start_at: Date | null;
    scheduled_end_at: Date | null;
  },
  dto: UpdateWorkshopOrderDto,
): boolean {
  return (
    existing.status === WorkshopOrderStatus.INTAKE &&
    existing.scheduled_start_at === null &&
    existing.scheduled_end_at === null &&
    dto.mechanicId !== undefined &&
    dto.bayId === undefined &&
    dto.scheduledStartAt === undefined &&
    dto.scheduledEndAt === undefined
  );
}

export async function executeUnscheduledMechanicUpdate(
  params: ExecuteBasicOrderUpdateParams & { currentMechanicId: string | null },
) {
  const { prisma, tenantId, siteId, id, dto, currentMechanicId } = params;
  return prisma.$transaction(async (tx) => {
    await assertAssignableBoardResources({
      tx,
      tenantId,
      siteId,
      mechanicId: dto.mechanicId,
    });
    if (dto.mechanicId !== currentMechanicId) {
      const running = await findRunningBoardWork(tx, tenantId, id);
      // PATCH has no handover field: started work needs the confirmation of /workshop/board/assign.
      assertHandoverConfirmed(running, undefined);
    }
    const updateResult = await tx.workshopOrder.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        ...expectedFieldsWhere(dto),
      },
      data: { ...basicOrderUpdateData(dto), mechanic_id: dto.mechanicId },
    });
    if (updateResult.count === 0) {
      await assertOrderFieldsNotStale(tx, { id, tenantId, siteId }, dto);
      throw new NotFoundException(`Workshop order ${id} not found`);
    }
    if (dto.billToCustomerId !== undefined) {
      await dropPrintedRepairOrders(tx, tenantId, id);
    }
    return tx.workshopOrder.findFirstOrThrow({
      where: { id, tenant_id: tenantId, site_id: siteId },
      include: ORDER_WITH_INVOICE_RELATIONS,
    });
  });
}

export async function executeBasicOrderUpdate(
  params: ExecuteBasicOrderUpdateParams,
) {
  const { prisma, tenantId, siteId, id, dto } = params;
  const write = async (db: Prisma.TransactionClient) => {
    const customFields =
      dto.custom_fields === undefined
        ? undefined
        : await mergeOrderCustomFields({
            tx: db,
            customFields: requireOrderCustomFields(params.customFields),
            auditService: params.auditService,
            scope: { tenantId, siteId, id },
            incoming: dto.custom_fields,
            expected: dto.expectedCustomFields,
          });
    const updateResult = await db.workshopOrder.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        ...expectedFieldsWhere(dto),
      },
      data: {
        ...basicOrderUpdateData(dto),
        ...(customFields ? { custom_fields: customFields } : {}),
      },
    });
    if (updateResult.count === 0) {
      await assertOrderFieldsNotStale(db, { id, tenantId, siteId }, dto);
      throw new NotFoundException(`Workshop order ${id} not found`);
    }
    if (dto.billToCustomerId !== undefined) {
      await dropPrintedRepairOrders(db, tenantId, id);
    }

    return db.workshopOrder.findFirstOrThrow({
      where: { id, tenant_id: tenantId, site_id: siteId },
      include: ORDER_WITH_INVOICE_RELATIONS,
    });
  };
  // A payer change and the sheets it drops are one write; custom fields need the row lock.
  return dto.billToCustomerId === undefined && dto.custom_fields === undefined
    ? write(prisma)
    : prisma.$transaction(write);
}

export function isOrderRetargeting(
  dto: UpdateWorkshopOrderDto,
  persistedSiteId: string,
): boolean {
  return dto.siteId !== undefined && dto.siteId !== persistedSiteId;
}

/**
 * Without a retarget, the order is only reachable from the site it is persisted on; a retarget may leave the
 * active site, so the check is skipped for it.
 */
export function assertActiveSiteMatch(
  isRetargeting: boolean,
  persistedSiteId: string,
  activeSiteId: string,
  id: string,
): void {
  if (!isRetargeting && persistedSiteId !== activeSiteId) {
    throw new NotFoundException(`Workshop order ${id} not found`);
  }
}

export function assertExpectedSiteMatch(
  expectedSiteId: string | undefined,
  persistedSiteId: string,
): void {
  if (expectedSiteId !== undefined && expectedSiteId !== persistedSiteId) {
    throw new ConflictException(
      'Workshop order site changed concurrently. Please refresh.',
    );
  }
}

function hasBringUpdateFields(dto: UpdateWorkshopOrderDto): boolean {
  return (
    dto.bringAt !== undefined ||
    dto.restoreBringAt !== undefined ||
    dto.customerWaits !== undefined ||
    dto.keyDrop !== undefined
  );
}

export function hasScheduleUpdateFields(dto: UpdateWorkshopOrderDto): boolean {
  return (
    dto.bayId !== undefined ||
    dto.scheduledStartAt !== undefined ||
    dto.scheduledEndAt !== undefined ||
    dto.mechanicId !== undefined ||
    hasBringUpdateFields(dto)
  );
}

const PARTY_REQUEST_FIELDS = new Set([
  'customerId',
  'vehicleId',
  'confirmedOpenOrderIds',
  'expectedSiteId',
  'overrideCustomerBlock',
  'blockOverrideReason',
]);

function assertPartyRequestAlone(dto: UpdateWorkshopOrderDto): void {
  const others = Object.entries(dto).some(
    ([field, value]) => value !== undefined && !PARTY_REQUEST_FIELDS.has(field),
  );
  if (others) {
    throw new BadRequestException({
      code: 'WORKSHOP_ORDER_PARTY_SEPARATE',
      message: 'Change customer and vehicle in a request of their own.',
    });
  }
}

/** AUT-4906: the same person again is no change, so an order with a former employee can still be saved. */
async function checkNewServiceAdvisor(
  prisma: PrismaService,
  tenantId: string,
  currentId: string | null,
  dto: UpdateWorkshopOrderDto,
): Promise<void> {
  if (dto.serviceAdvisorId === undefined) return;
  if (dto.serviceAdvisorId === currentId) {
    delete dto.serviceAdvisorId;
    // A repeated request must not fail because its first try already worked.
    delete dto.expectedServiceAdvisorId;
    return;
  }
  if (!dto.serviceAdvisorId) return;
  await assertServiceAdvisor(prisma, tenantId, dto.serviceAdvisorId);
}

export async function executeUpdateOrder(
  services: WorkshopIntakeServices,
  id: string,
  dto: UpdateWorkshopOrderDto,
): Promise<WorkshopOrderWithRelations> {
  const tenantId = await services.tenantContext.getTenantId();
  const activeSiteId = await services.siteContext.getSiteId();
  const authorizedSiteIds = await services.siteContext.listAuthorizedSiteIds();

  const existing = await services.prisma.workshopOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
    include: ORDER_WITH_INVOICE_RELATIONS,
  });
  if (!existing) {
    throw new NotFoundException(`Workshop order ${id} not found`);
  }
  assertOrderEditable(existing);
  // AUT-4588: the same payer again is no change, so the numbers on the order stay.
  if (dto.billToCustomerId === existing.bill_to_customer_id) {
    delete dto.billToCustomerId;
  }
  for (const customerId of [dto.billToCustomerId, dto.approverCustomerId]) {
    if (!customerId) continue;
    await assertBillToCustomerInTenant(services.prisma, tenantId, customerId);
  }
  await checkNewServiceAdvisor(
    services.prisma,
    tenantId,
    existing.service_advisor_id,
    dto,
  );
  const persistedSiteId = assertPersistedSiteId(
    existing.site_id,
    'Workshop order site ownership is required',
  );

  const isRetargeting = isOrderRetargeting(dto, persistedSiteId);
  assertActiveSiteMatch(isRetargeting, persistedSiteId, activeSiteId, id);
  assertExpectedSiteMatch(dto.expectedSiteId, persistedSiteId);

  // AUT-4030: customer and vehicle are corrected in a request of their own.
  if (hasPartyFields(dto)) {
    assertPartyRequestAlone(dto);
    return executePartyChange({
      services,
      tenantId,
      siteId: persistedSiteId,
      id,
      dto,
    });
  }

  if (
    dto.custom_fields !== undefined &&
    (isRetargeting ||
      hasIntakeValueFields(dto) ||
      hasScheduleUpdateFields(dto))
  ) {
    throw customFieldsSeparateError();
  }

  // AUT-4624: whoever pays after the change is checked, also the ordering customer once the payer is removed.
  const recordPayerException = await checkPayerBlock({
    db: services.prisma,
    tenantId,
    // An unchanged payer was dropped from the dto above.
    payerId:
      dto.billToCustomerId === undefined
        ? null
        : orderPayerOf({
            customer_id: existing.customer_id,
            bill_to_customer_id: dto.billToCustomerId,
          }).customerId,
    orderId: id,
    override: dto,
    getUser: () => services.tenantContext.getAuthenticatedUser(),
  });
  const recordCreditException = await checkCreditRelease({
    services,
    tenantId,
    id,
    dto,
    existing,
    persistedSiteId,
  });
  const updated = await applyOrderUpdate({
    services,
    tenantId,
    id,
    dto,
    existing,
    persistedSiteId,
    isRetargeting,
  });
  await recordPayerException({
    orderId: id,
    auditService: services.auditService,
  });
  // Only now: an update that failed must not count as confirmed.
  await services.prisma.$transaction(recordCreditException);
  return updated;
}

/** AUT-4907: giving a released order a mechanic releases its work, paid by whoever pays after the change. */
async function checkCreditRelease(params: {
  services: WorkshopIntakeServices;
  tenantId: string;
  id: string;
  dto: UpdateWorkshopOrderDto;
  existing: { status: WorkshopOrderStatus; mechanic_id: string | null };
  persistedSiteId: string;
}) {
  const { services, tenantId, id, dto, existing, persistedSiteId } = params;
  const releases =
    dto.mechanicId &&
    dto.mechanicId !== existing.mechanic_id &&
    CREDIT_LIMIT_OPEN_STATUSES.includes(existing.status);
  if (!releases) return () => Promise.resolve();
  return services.prisma.$transaction((tx) =>
    checkWorkshopCreditAcknowledged({
      tx,
      tenantId,
      siteId: persistedSiteId,
      orderId: id,
      reason: dto.creditLimitReason,
      firebaseUid: services.tenantContext.getAuthenticatedUser()?.userId,
      auditService: services.auditService,
      billToCustomerId: dto.billToCustomerId,
    }),
  );
}

async function applyOrderUpdate(params: {
  services: WorkshopIntakeServices;
  tenantId: string;
  id: string;
  dto: UpdateWorkshopOrderDto;
  existing: Parameters<typeof executeUpdateOrderRetargeting>[0]['existing'] &
    Parameters<typeof executeRescheduleOrder>[0]['existing'] & {
      mechanic_id: string | null;
    };
  persistedSiteId: string;
  isRetargeting: boolean;
}): Promise<WorkshopOrderWithRelations> {
  const {
    services,
    tenantId,
    id,
    dto,
    existing,
    persistedSiteId,
    isRetargeting,
  } = params;

  if (hasIntakeValueFields(dto)) {
    return executeIntakeValuesUpdate({
      services,
      tenantId,
      siteId: persistedSiteId,
      id,
      dto,
      otherData: basicOrderUpdateData(dto),
      movesOrder: isRetargeting || hasScheduleUpdateFields(dto),
    });
  }

  if (isRetargeting) {
    return executeUpdateOrderRetargeting({
      prisma: services.prisma,
      tenantContext: services.tenantContext,
      partsRequisitionService: services.partsRequisitionService,
      domainEventStore: services.domainEventStore,
      defaultLocations: services.defaultLocations,
      tenantId,
      id,
      existing,
      persistedSiteId,
      dto,
    });
  }

  if (isUnscheduledMechanicChange(existing, dto)) {
    return executeUnscheduledMechanicUpdate({
      prisma: services.prisma,
      tenantId,
      siteId: persistedSiteId,
      id,
      dto,
      currentMechanicId: existing.mechanic_id,
    });
  }

  if (hasScheduleUpdateFields(dto)) {
    return executeRescheduleOrder({
      prisma: services.prisma,
      scheduleService: services.scheduleService,
      domainEventStore: services.domainEventStore,
      tenantId,
      siteId: persistedSiteId,
      id,
      existing,
      dto,
    });
  }

  return executeBasicOrderUpdate({
    prisma: services.prisma,
    customFields: services.customFields,
    auditService: services.auditService,
    tenantId,
    siteId: persistedSiteId,
    id,
    dto,
  });
}
