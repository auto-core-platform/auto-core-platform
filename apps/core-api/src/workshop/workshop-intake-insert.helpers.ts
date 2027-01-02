import {
  assertScheduleWindowPlausible,
  parseScheduleInstant,
} from './workshop-schedule-instant.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleStockStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import type { CreateWorkshopOrderDto } from './dto/create-workshop-order.dto.js';
import {
  parseAppointmentSlot,
  type WorkshopScheduleService,
} from './workshop-schedule.service.js';
import type { WorkshopOrderWithRelations } from './workshop-order.helpers.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import { assertAssignableBoardResources } from './workshop-board-assign.helpers.js';
import {
  LIVE_ORDER_STATUSES,
  findLiveOrderForVehicle,
  ORDER_WITH_RELATIONS,
} from './workshop-intake-query.helpers.js';
import {
  assertNoLiveOrderOnDays,
  assertScheduledTextsUnchanged,
  expectedTextsWhere,
  resolveScheduledOrderTarget,
  vehicleHasActiveOrderConflict,
} from './workshop-intake-scheduled.helpers.js';
import {
  createPickerlTaskAndInspection,
  pickerlOrderMatch,
} from './workshop-pickerl.helpers.js';
import { assertSplitInvoicingAllowedFor } from './workshop-cost-bearer.helpers.js';
import { createAppointmentTypeTask } from '../online-booking/online-booking-accept-task.helpers.js';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import {
  appendWorkshopOrderScheduledDomainEvent,
  appendWorkshopOrderStatusChangedDomainEvent,
} from './workshop-domain-event.helpers.js';
import {
  dropPrintedRepairOrders,
  payerUpdateData,
} from './workshop-order-payer.helpers.js';
import { lockAllTasksOfOrder } from './workshop-order-tasks-lock.js';
import { advanceVehicleMileage } from './workshop-odometer.helpers.js';
import { planNewOrderBringTime } from './workshop-bring-plan.js';
import { captureIntakeSnapshot } from './workshop-intake-snapshot.js';
import { fillEmptyServiceAdvisor } from './workshop-service-advisor.js';
import { randomUUID } from 'node:crypto';

export interface ExecuteCreateOrderParams {
  /** AUT-4283: validated values for a new order, and the keys sent, for a taken-over appointment. */
  customFields?: Prisma.InputJsonObject;
  mergeCustomFields?: (
    tx: Prisma.TransactionClient,
    orderId: string,
  ) => Promise<void>;
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  dto: CreateWorkshopOrderDto;
  purpose: WorkshopOrderPurpose;
  vehicleId: string;
  isScheduled: boolean;
  scheduleService: Pick<WorkshopScheduleService, 'assertCanBook'>;
  generateOrderNumber: (tx: Prisma.TransactionClient) => Promise<string>;
  domainEventStore: DomainEventStoreService;
  traceId?: string;
  billToCustomerId?: string | null;
  /** AUT-4906: adviser of a new order; a taken-over appointment keeps its own. */
  serviceAdvisorId: string | null;
  /** AUT-4906: the adviser who receives the car; fills a taken-over appointment without one. */
  receivingAdvisorId?: string | null;
  afterPromoteScheduledOrder?: (
    tx: Prisma.TransactionClient,
    orderId: string,
  ) => Promise<void>;
}

export interface InsertWorkshopOrderParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  dto: CreateWorkshopOrderDto;
  purpose: WorkshopOrderPurpose;
  /** The slot of a planned order; `bayId` is null while no bay is chosen yet. */
  booked:
    | (Omit<
        Awaited<ReturnType<WorkshopScheduleService['assertCanBook']>>,
        'bayId'
      > & { bayId: string | null })
    | null;
  orderNumber: string;
  billToCustomerId?: string | null;
  serviceAdvisorId: string | null;
  bringColumns?: Awaited<ReturnType<typeof planNewOrderBringTime>>;
  /** AUT-4283: validated values of a new order. */
  customFields?: Prisma.InputJsonObject;
}

export async function assertNoLiveOrderForVehicle(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  vehicleId: string,
  ignoreScheduled = false,
  confirmedOrderIds?: readonly string[],
): Promise<void> {
  const live = await findLiveOrderForVehicle(
    tx,
    tenantId,
    siteId,
    vehicleId,
    ignoreScheduled,
    confirmedOrderIds,
  );
  if (live) {
    throw vehicleHasActiveOrderConflict(live);
  }
}

/** AUT-3911: only a sent choice is written, so a taken-over appointment keeps its own. */
function defaultBearerData(dto: CreateWorkshopOrderDto) {
  return dto.defaultCostBearer
    ? { default_cost_bearer: dto.defaultCostBearer }
    : {};
}

/** AUT-1962: pickup promise, callback number and approval limit given at intake; only sent values are written. */
export function intakeCommitmentData(dto: CreateWorkshopOrderDto) {
  return {
    ...(dto.pickupPromisedAt
      ? { pickup_promised_at: new Date(dto.pickupPromisedAt) }
      : {}),
    ...(dto.callbackPhone?.trim()
      ? { callback_phone: dto.callbackPhone.trim() }
      : {}),
    ...(dto.approvalLimitCents !== undefined
      ? { approval_limit_cents: dto.approvalLimitCents }
      : {}),
  };
}

/**
 * AUT-4624: "other payer" chosen at check-in (the id was checked against the tenant before). A payer who really changes
 * starts without the previous payer's order number and approval, as on an order update.
 */
async function checkInPayerData(
  tx: Prisma.TransactionClient,
  order: { id: string; tenantId: string; siteId: string },
  { billToCustomerId, purpose }: CreateWorkshopOrderDto,
): Promise<Prisma.WorkshopOrderUncheckedUpdateManyInput> {
  if (
    billToCustomerId === undefined ||
    purpose === WorkshopOrderPurpose.STOCK_PREP
  ) {
    return {};
  }
  const booked = await tx.workshopOrder.findFirst({
    where: { id: order.id, tenant_id: order.tenantId, site_id: order.siteId },
    select: { bill_to_customer_id: true },
  });
  return booked?.bill_to_customer_id === billToCustomerId
    ? {}
    : payerUpdateData({ billToCustomerId });
}

/** AUT-3912: "not readable" is stored only where no number came with it. */
function unreadableColumns(dto: CreateWorkshopOrderDto) {
  return {
    ...(dto.odometerUnreadable && dto.odometer === undefined
      ? { odometer_unreadable: true }
      : {}),
    ...(dto.fuelLevelUnreadable && dto.fuelLevel === undefined
      ? { fuel_level_unreadable: true }
      : {}),
  };
}

export async function tryPromoteScheduledOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  dto: CreateWorkshopOrderDto,
  domainEventStore: DomainEventStoreService,
  receivingAdvisorId?: string | null,
): Promise<WorkshopOrderWithRelations | null> {
  const target = await resolveScheduledOrderTarget(tx, tenantId, siteId, dto);
  if (!target) {
    return null;
  }
  const payerChange = await checkInPayerData(
    tx,
    { id: target.id, tenantId, siteId },
    dto,
  );
  const snapshot = await captureIntakeSnapshot(tx, {
    tenantId,
    siteId,
    orderId: target.id,
    vehicleId: dto.vehicleId,
  });
  const promoted = await tx.workshopOrder.updateMany({
    where: {
      id: target.id,
      tenant_id: tenantId,
      site_id: siteId,
      status: WorkshopOrderStatus.SCHEDULED,
      ...expectedTextsWhere(dto),
    },
    data: {
      status: WorkshopOrderStatus.INTAKE,
      ...(snapshot ? { intake_snapshot: snapshot } : {}),
      // The appointment is over once the vehicle arrives, so the open reschedule notice goes (AUT-2649).
      reschedule_notice_from_start_at: null,
      odometer: dto.odometer ?? null,
      fuel_level: dto.fuelLevel ?? null,
      ...unreadableColumns(dto),
      reported_issue: dto.reportedIssue,
      notes: dto.notes,
      ...intakeCommitmentData(dto),
      ...payerChange,
      ...defaultBearerData(dto),
    },
  });

  if (promoted.count === 0) {
    // First: the scheduled order itself counts as a live order below.
    await assertScheduledTextsUnchanged(
      tx,
      { id: target.id, tenantId, siteId },
      dto,
    );
    const live = await findLiveOrderForVehicle(
      tx,
      tenantId,
      siteId,
      dto.vehicleId,
    );
    if (live) {
      throw vehicleHasActiveOrderConflict(live);
    }
    return null;
  }
  if (payerChange.bill_to_customer_id !== undefined) {
    await dropPrintedRepairOrders(tx, tenantId, target.id);
  }

  await fillEmptyServiceAdvisor(
    tx,
    { tenantId, siteId, orderId: target.id },
    receivingAdvisorId,
    // Marks the automatic person, so taking the intake back removes only that one.
    snapshot
      ? {
          intake_snapshot: {
            ...(snapshot as Prisma.InputJsonObject),
            filledServiceAdvisorId: receivingAdvisorId,
          },
        }
      : {},
  );

  await appendWorkshopOrderStatusChangedDomainEvent(tx, domainEventStore, {
    tenantId,
    siteId,
    orderId: target.id,
    fromStatus: WorkshopOrderStatus.SCHEDULED,
    toStatus: WorkshopOrderStatus.INTAKE,
  });

  const order = await tx.workshopOrder.findFirst({
    where: { id: target.id, tenant_id: tenantId, site_id: siteId },
    include: ORDER_WITH_RELATIONS,
  });
  if (!order) {
    throw new NotFoundException(
      `Workshop order ${target.id} not found after promote`,
    );
  }
  return order;
}

export async function reserveStockPrepVehicle(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
): Promise<void> {
  const flipped = await tx.vehicle.updateMany({
    where: {
      id: vehicleId,
      tenant_id: tenantId,
      stock_status: {
        in: [VehicleStockStatus.IN_STOCK, VehicleStockStatus.RESERVED],
      },
    },
    data: { stock_status: VehicleStockStatus.IN_PREP },
  });
  if (flipped.count === 0) {
    throw new ConflictException(
      'Vehicle is no longer available for stock prep',
    );
  }
}

function scheduleWindowError(code: string): BadRequestException {
  return new BadRequestException({ code, message: code });
}

/**
 * The window of an unbooked order. Start and end are stored only as a valid pair (end after start),
 * because the planner and the bay conflict check only use a slot when both are set.
 */
function resolveUnbookedWindow(
  dto: CreateWorkshopOrderDto,
): { scheduled_start_at: Date; scheduled_end_at: Date } | null {
  if (!dto.scheduledStartAt && !dto.scheduledEndAt) {
    return null;
  }
  if (!dto.scheduledStartAt) {
    throw scheduleWindowError('WORKSHOP_SCHEDULE_START_REQUIRED');
  }
  if (!dto.scheduledEndAt) {
    throw scheduleWindowError('WORKSHOP_SCHEDULE_END_REQUIRED');
  }
  const start = parseScheduleInstant(dto.scheduledStartAt);
  const end = parseScheduleInstant(dto.scheduledEndAt);
  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    end <= start
  ) {
    throw scheduleWindowError('WORKSHOP_SCHEDULE_END_BEFORE_START');
  }
  assertScheduleWindowPlausible(start, end);
  return { scheduled_start_at: start, scheduled_end_at: end };
}

/**
 * AUT-2836: an appointment booked on the phone has a start and end but no bay yet; it is planned without one and
 * shows up in the planner's "not yet planned" list. Anything else scheduled needs the full bay booking.
 */
function unbookedAppointment(dto: CreateWorkshopOrderDto) {
  if (dto.status !== WorkshopOrderStatus.SCHEDULED || dto.bayId) return null;
  if (!dto.scheduledStartAt || !dto.scheduledEndAt) return null;
  const { start, end } = parseAppointmentSlot(
    dto.scheduledStartAt,
    dto.scheduledEndAt,
    dto.allowPastStart,
  );
  return { start, end, mechanicId: dto.mechanicId ?? null, bayId: null };
}

async function resolveScheduledSlot(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  dto: CreateWorkshopOrderDto,
  scheduleService: Pick<WorkshopScheduleService, 'assertCanBook'>,
): Promise<InsertWorkshopOrderParams['booked']> {
  const unbooked = unbookedAppointment(dto);
  if (!unbooked) return scheduleService.assertCanBook(dto, undefined, tx);
  await assertAssignableBoardResources({
    tx,
    tenantId,
    siteId,
    mechanicId: dto.mechanicId,
  });
  return unbooked;
}

/**
 * An unbooked order starts at intake; a provided mechanic, bay and start/end are stored right away, a booked one is scheduled into the slot.
 */
function resolveOrderScheduleFields(
  booked: InsertWorkshopOrderParams['booked'],
  dto: CreateWorkshopOrderDto,
) {
  if (!booked) {
    return {
      status: WorkshopOrderStatus.INTAKE,
      ...resolveUnbookedWindow(dto),
      ...(dto.mechanicId != null && { mechanic_id: dto.mechanicId }),
      ...(dto.bayId != null && { bay_id: dto.bayId }),
    };
  }
  return {
    status: WorkshopOrderStatus.SCHEDULED,
    bay_id: booked.bayId,
    mechanic_id: booked.mechanicId,
    scheduled_start_at: booked.start,
    scheduled_end_at: booked.end,
  };
}

export async function insertWorkshopOrder(
  params: InsertWorkshopOrderParams,
): Promise<WorkshopOrderWithRelations> {
  const { tx, tenantId, siteId, dto, purpose, booked, orderNumber } = params;
  if (purpose === WorkshopOrderPurpose.CUSTOMER_REPAIR && dto.customerId) {
    const { liftCustomerLegacyRestrictionIfPresent } =
      await import('../customer/customer-legacy-restriction.js');
    await liftCustomerLegacyRestrictionIfPresent(tx, {
      tenantId,
      customerId: dto.customerId,
      source: 'workshop_order.create',
      reason: 'NEW_INTERACTION',
    });
  }
  const vehicle = await tx.vehicle.findFirst({
    where: { id: dto.vehicleId, tenant_id: tenantId },
    select: { mileage: true, owner_change_count: true },
  });
  return tx.workshopOrder.create({
    data: {
      tenant_id: tenantId,
      site_id: siteId,
      order_number: orderNumber,
      // AUT-4030: an accepted order overwrites the car's mileage right after this; an appointment does not.
      ...(vehicle && !booked
        ? { mileage_before_intake: { mileage: vehicle.mileage } }
        : {}),
      // AUT-4283: vehicle fields are only printed while the owner is the one of this moment.
      vehicle_owner_change_count: vehicle?.owner_change_count ?? 0,
      ...(params.customFields ? { custom_fields: params.customFields } : {}),
      purpose,
      customer_id:
        purpose === WorkshopOrderPurpose.CUSTOMER_REPAIR
          ? dto.customerId
          : null,
      ...(params.billToCustomerId
        ? { bill_to_customer_id: params.billToCustomerId }
        : {}),
      service_advisor_id: params.serviceAdvisorId,
      vehicle_id: dto.vehicleId,
      ...defaultBearerData(dto),
      odometer: dto.odometer ?? null,
      fuel_level: dto.fuelLevel ?? null,
      ...unreadableColumns(dto),
      reported_issue: dto.reportedIssue,
      notes: dto.notes,
      ...intakeCommitmentData(dto),
      ...resolveOrderScheduleFields(booked, dto),
      ...params.bringColumns,
    },
    include: ORDER_WITH_RELATIONS,
  });
}

/** A live order of the vehicle, the new or taken-over one included, that already has §57a work. */
async function hasOpenPickerlOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
): Promise<boolean> {
  // site-scope-exempt: AUT-3922 an open §57a order at any site rules out a second task
  const found = await tx.workshopOrder.findFirst({
    where: {
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      status: { in: LIVE_ORDER_STATUSES },
      OR: [
        { tasks: { some: { tenant_id: tenantId, is_pickerl: true } } },
        pickerlOrderMatch(tenantId),
      ],
    },
    select: { id: true },
  });
  return found !== null;
}

/**
 * Creates the §57a inspection task on the order when requested. The order is reloaded afterwards
 * so the caller receives the task graph; otherwise the order is returned as-is.
 */
export async function attachPickerlTaskIfRequested(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  order: WorkshopOrderWithRelations,
  createPickerlTask: boolean | undefined,
  /** AUT-3922: ticked at intake, so no second §57a task when the vehicle already has an open one. */
  withIntake?: boolean,
): Promise<WorkshopOrderWithRelations> {
  if (
    !createPickerlTask ||
    (withIntake && (await hasOpenPickerlOrder(tx, tenantId, order.vehicle_id)))
  ) {
    return order;
  }
  await createPickerlTaskAndInspection(tx, tenantId, order.id);
  return tx.workshopOrder.findFirstOrThrow({
    where: { id: order.id, tenant_id: tenantId, site_id: siteId },
    include: ORDER_WITH_RELATIONS,
  });
}

/**
 * AUT-2077: a scheduled order created from the planner keeps its appointment type as a task (tenant-scoped,
 * active types only). The order is reloaded so the caller receives the task graph.
 */
export async function attachAppointmentTypeTaskIfRequested(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  order: WorkshopOrderWithRelations,
  appointmentTypeId: string | undefined,
): Promise<WorkshopOrderWithRelations> {
  if (!appointmentTypeId) {
    return order;
  }
  const type = await tx.workshopAppointmentType.findFirst({
    where: { id: appointmentTypeId, tenant_id: tenantId, is_active: true },
    select: { id: true },
  });
  if (!type) {
    throw new NotFoundException('Appointment type not found');
  }
  await createAppointmentTypeTask(tx, tenantId, order.id, type.id);
  return tx.workshopOrder.findFirstOrThrow({
    where: { id: order.id, tenant_id: tenantId, site_id: siteId },
    include: ORDER_WITH_RELATIONS,
  });
}

/** The check-in reserves planned parts on tasks of the appointment, so they come before the site and the order row. */
async function lockTasksOfCheckedInAppointment({
  tx,
  tenantId,
  siteId,
  dto,
  isScheduled,
}: ExecuteCreateOrderParams): Promise<void> {
  if (isScheduled) return;
  const target = await resolveScheduledOrderTarget(tx, tenantId, siteId, dto);
  if (target) {
    await lockAllTasksOfOrder(tx, { tenantId, orderId: target.id });
  }
}

export async function executeCreateOrder(
  params: ExecuteCreateOrderParams,
): Promise<WorkshopOrderWithRelations> {
  const {
    tx,
    tenantId,
    siteId,
    dto,
    purpose,
    vehicleId,
    isScheduled,
    scheduleService,
    generateOrderNumber,
    domainEventStore,
    traceId,
    billToCustomerId,
    serviceAdvisorId,
    receivingAdvisorId,
    afterPromoteScheduledOrder,
    customFields,
    mergeCustomFields,
  } = params;

  await lockTasksOfCheckedInAppointment(params);
  await lockSitesAndAssertActive(tx, tenantId, [siteId], 'FOR NO KEY UPDATE');
  await assertSplitInvoicingAllowedFor(tx, tenantId, [dto.defaultCostBearer]);

  if (!isScheduled) {
    await assertAssignableBoardResources({
      tx,
      tenantId,
      siteId,
      mechanicId: dto.mechanicId,
      bayId: dto.bayId,
    });
    const promoted = await tryPromoteScheduledOrder(
      tx,
      tenantId,
      siteId,
      dto,
      domainEventStore,
      receivingAdvisorId,
    );
    if (promoted) {
      await mergeCustomFields?.(tx, promoted.id);
      await advanceVehicleMileage(tx, tenantId, dto.vehicleId, dto.odometer);
      if (afterPromoteScheduledOrder) {
        await afterPromoteScheduledOrder(tx, promoted.id);
      }
      return attachPickerlTaskIfRequested(
        tx,
        tenantId,
        siteId,
        promoted,
        dto.createPickerlTask,
        dto.pickerlWithIntake,
      );
    }
  }
  if (isScheduled) {
    await assertNoLiveOrderOnDays(tx, tenantId, siteId, dto);
  } else {
    await assertNoLiveOrderForVehicle(
      tx,
      tenantId,
      siteId,
      dto.vehicleId,
      dto.createSeparate === true,
      dto.confirmedOpenOrderIds,
    );
  }

  if (purpose === WorkshopOrderPurpose.STOCK_PREP) {
    await reserveStockPrepVehicle(tx, tenantId, vehicleId);
  }

  const booked = isScheduled
    ? await resolveScheduledSlot(tx, tenantId, siteId, dto, scheduleService)
    : null;

  const bringColumns = await planNewOrderBringTime({
    tx,
    tenantId,
    siteId,
    purpose,
    booked,
    request: dto,
  });

  const orderNumber = await generateOrderNumber(tx);
  const order = await insertWorkshopOrder({
    tx,
    tenantId,
    siteId,
    dto,
    purpose,
    booked,
    orderNumber,
    billToCustomerId,
    serviceAdvisorId,
    bringColumns,
    customFields,
  });
  if (!isScheduled) {
    await advanceVehicleMileage(tx, tenantId, dto.vehicleId, dto.odometer);
  }
  if (isScheduled && booked) {
    const occurredAt = booked.start;
    await appendWorkshopOrderScheduledDomainEvent(tx, domainEventStore, {
      tenantId,
      siteId,
      orderId: order.id,
      occurredAt,
      traceId: traceId ?? randomUUID(),
    });
  }
  const withTypeTask = await attachAppointmentTypeTaskIfRequested(
    tx,
    tenantId,
    siteId,
    order,
    isScheduled ? dto.appointmentTypeId : undefined,
  );
  return attachPickerlTaskIfRequested(
    tx,
    tenantId,
    siteId,
    withTypeTask,
    dto.createPickerlTask,
    dto.pickerlWithIntake,
  );
}
