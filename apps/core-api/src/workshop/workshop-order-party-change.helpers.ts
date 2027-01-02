import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  StaffTaskStatus,
  WorkshopApproverKind,
  WorkshopCheckInStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import { assertBillToCustomerInTenant } from '../customer/customer-bill-to.helpers.js';
import { orderPayerOf } from '../invoices/payer/order-payer.js';
import type { UpdateWorkshopOrderDto } from './dto/update-workshop-order.dto.js';
import type { WorkshopOrderPartyChangeStatusDto } from './dto/workshop-order-party-change.dto.js';
import { UNSENT_ESTIMATE_STATUSES } from './workshop-approval-limit.js';
import { lockWorkshopOrderForUpdate } from './workshop-check-in-lock.helpers.js';
import {
  findLiveOrderForVehicle,
  ORDER_WITH_INVOICE_RELATIONS,
} from './workshop-intake-query.helpers.js';
import { vehicleHasActiveOrderConflict } from './workshop-intake-scheduled.helpers.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';
import type { IntakeSnapshot } from './workshop-intake-snapshot.js';
import {
  INTAKE_VALUES_AUDIT_ENTITY,
  INTAKE_VALUES_AUDIT_SOURCE,
} from './workshop-intake-values.helpers.js';
import {
  dropPrintedRepairOrders,
  payerUpdateData,
} from './workshop-order-payer.helpers.js';
import { checkPayerBlock } from './workshop-payer-block.helpers.js';
import { assertOrderEditable } from './workshop-order.helpers.js';
import { hasSignedRepairOrder } from './workshop-repair-order.gate.js';

export type PartyBlock = NonNullable<
  WorkshopOrderPartyChangeStatusDto['block']
>;

const BLOCK_ERRORS: Record<PartyBlock, { code: string; message: string }> = {
  SIGNED: {
    code: 'WORKSHOP_ORDER_PARTY_SIGNED',
    message: 'Customer and vehicle are fixed: something was signed.',
  },
  ESTIMATE_SENT: {
    code: 'WORKSHOP_ORDER_PARTY_ESTIMATE_SENT',
    message:
      'Customer and vehicle are fixed: an estimate was sent or approved.',
  },
  INVOICE: {
    code: 'WORKSHOP_ORDER_PARTY_INVOICE',
    message: 'Customer and vehicle are fixed: an invoice exists.',
  },
};

const VEHICLE_RECORDS_ERROR = {
  code: 'WORKSHOP_ORDER_VEHICLE_HAS_RECORDS',
  message: 'The vehicle already has records from this order.',
};

type Db = Prisma.TransactionClient;
type OrderScope = { tenantId: string; orderId: string };

/** A completed check-in, a signed repair order or anything signed for the order or its estimate. */
async function isSigned(db: Db, { tenantId, orderId }: OrderScope) {
  const checkIn = await db.workshopCheckIn.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: WorkshopCheckInStatus.COMPLETED,
    },
    select: { id: true },
  });
  if (checkIn) return true;
  if (await hasSignedRepairOrder(db, { tenantId, orderId })) return true;
  const signature = await db.signatureRequest.findFirst({
    where: {
      tenant_id: tenantId,
      signed_at: { not: null },
      OR: [
        { workshop_order_id: orderId },
        {
          workshop_estimate_version: {
            estimate: { workshop_order_id: orderId },
          },
        },
      ],
    },
    select: { id: true },
  });
  return Boolean(signature);
}

/** Sent, or decided without sending (phone approval); a replaced version keeps its approval. */
async function isEstimateSent(db: Db, { tenantId, orderId }: OrderScope) {
  const sent = await db.workshopEstimateVersion.findFirst({
    where: {
      tenant_id: tenantId,
      estimate: { workshop_order_id: orderId },
      OR: [
        { sent_at: { not: null } },
        { status: { notIn: [...UNSENT_ESTIMATE_STATUSES] } },
        { approvals: { some: { tenant_id: tenantId } } },
      ],
    },
    select: { id: true },
  });
  return Boolean(sent);
}

/** Drafts and down payment invoices count too. */
async function hasInvoice(db: Db, { tenantId, orderId }: OrderScope) {
  const invoice = await db.invoice.findFirst({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: { id: true },
  });
  if (invoice) return true;
  const downPayment = await db.invoiceDownPayment.findFirst({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: { id: true },
  });
  return Boolean(downPayment);
}

/** What fixes customer and vehicle: signature, sent estimate or invoice. */
export async function findPartyBlock(
  db: Db,
  scope: OrderScope,
): Promise<PartyBlock | null> {
  if (await isSigned(db, scope)) return 'SIGNED';
  if (await isEstimateSent(db, scope)) return 'ESTIMATE_SENT';
  return (await hasInvoice(db, scope)) ? 'INVOICE' : null;
}

/** A §57a result is tied to the order only through the task it was captured for. */
async function findInspectionRecord(db: Db, { tenantId, orderId }: OrderScope) {
  const tasks = await db.workshopTask.findMany({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: { id: true },
  });
  return db.vehicleInspectionRecord.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_task_id: { in: tasks.map((task) => task.id) },
    },
    select: { id: true },
  });
}

/** Records that belong to the car and cannot move to another one. */
async function hasVehicleRecords(db: Db, scope: OrderScope) {
  const { tenantId, orderId } = scope;
  const query = {
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: { id: true },
  };
  const found = [
    await db.tyreMeasurement.findFirst(query),
    await db.tyreSetPreparation.findFirst(query),
    await db.tyreSetOutboundAssignment.findFirst(query),
    await db.tyreSetEvent.findFirst(query),
    await db.inspectionMeasurement.findFirst(query),
    await db.warrantyClaim.findFirst(query),
    await db.vehicleLedgerEntry.findFirst(query),
    await db.vehicleArrivalCheck.findFirst({
      where: { tenant_id: tenantId, repair_workshop_order_id: orderId },
      select: { id: true },
    }),
    await findInspectionRecord(db, scope),
  ];
  return found.some(Boolean);
}

/** True when the order can change its parties at all (not invoiced, cancelled or dealer stock). */
function hasChangeableParties(order: {
  status: WorkshopOrderStatus;
  purpose: WorkshopOrderPurpose;
}): boolean {
  return (
    order.status !== WorkshopOrderStatus.INVOICED &&
    order.status !== WorkshopOrderStatus.CANCELLED &&
    order.purpose === WorkshopOrderPurpose.CUSTOMER_REPAIR
  );
}

export async function executeGetPartyChangeStatus(
  services: Pick<
    WorkshopIntakeServices,
    'prisma' | 'tenantContext' | 'siteContext'
  >,
  id: string,
): Promise<WorkshopOrderPartyChangeStatusDto> {
  const tenantId = await services.tenantContext.getTenantId();
  const siteId = await services.siteContext.getSiteId();
  const order = await services.prisma.workshopOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    select: { status: true, purpose: true },
  });
  if (!order) throw new NotFoundException(`Workshop order ${id} not found`);
  if (!hasChangeableParties(order)) {
    return { available: false, block: null, vehicleBlocked: false };
  }
  const scope = { tenantId, orderId: id };
  const block = await findPartyBlock(services.prisma, scope);
  const vehicleBlocked =
    block === null && (await hasVehicleRecords(services.prisma, scope));
  return { available: true, block, vehicleBlocked };
}

export function hasPartyFields(dto: UpdateWorkshopOrderDto): boolean {
  return dto.customerId !== undefined || dto.vehicleId !== undefined;
}

type PartyOrder = {
  id: string;
  status: WorkshopOrderStatus;
  purpose: WorkshopOrderPurpose;
  customer_id: string | null;
  vehicle_id: string;
  bill_to_customer_id: string | null;
  approver_kind: WorkshopApproverKind;
  approver_customer_id: string | null;
  odometer: number | null;
  intake_snapshot: Prisma.JsonValue;
  mileage_before_intake: Prisma.JsonValue;
};

async function defaultPayerOf(
  db: Db,
  tenantId: string,
  customerId: string | null,
): Promise<string | null> {
  if (!customerId) return null;
  const customer = await assertBillToCustomerInTenant(db, tenantId, customerId);
  return customer.default_bill_to_customer_id;
}

/**
 * A payer the advisor picked stays; a payer that only came from the old customer's default follows the new one.
 * Undefined when the payer does not change.
 */
export async function nextPayer(
  db: Db,
  tenantId: string,
  order: Pick<PartyOrder, 'customer_id' | 'bill_to_customer_id'>,
  customerId: string,
): Promise<string | null | undefined> {
  const previousDefault = await defaultPayerOf(db, tenantId, order.customer_id);
  const followsDefault = order.bill_to_customer_id === previousDefault;
  // Read in every case: it is also the tenant check of the new customer.
  const newDefault = await defaultPayerOf(db, tenantId, customerId);
  const picked = followsDefault ? newDefault : order.bill_to_customer_id;
  const next = picked === customerId ? null : picked;
  return next === order.bill_to_customer_id ? undefined : next;
}

type PayerParties = Pick<PartyOrder, 'customer_id' | 'bill_to_customer_id'> & {
  approver_customer_id: string | null;
};

/** The payer and approver columns that change with the customer. */
async function payerColumnsFor(
  tx: Db,
  tenantId: string,
  parties: PayerParties,
  customerId: string,
) {
  const billToCustomerId = await nextPayer(tx, tenantId, parties, customerId);
  const approverIsNewCustomer = parties.approver_customer_id === customerId;
  return payerUpdateData({
    billToCustomerId,
    ...(approverIsNewCustomer
      ? { approverKind: WorkshopApproverKind.CUSTOMER }
      : {}),
  });
}

async function assertVehicleChangeable(
  tx: Db,
  params: { tenantId: string; siteId: string; order: PartyOrder },
  dto: UpdateWorkshopOrderDto,
  vehicleId: string,
): Promise<{ mileage: number | null; owner_change_count: number }> {
  const { tenantId, siteId, order } = params;
  const vehicle = await tx.vehicle.findFirst({
    where: { id: vehicleId, tenant_id: tenantId },
    select: { mileage: true, owner_change_count: true },
  });
  if (!vehicle) throw new NotFoundException(`Vehicle ${vehicleId} not found`);
  if (await hasVehicleRecords(tx, { tenantId, orderId: order.id })) {
    throw new ConflictException(VEHICLE_RECORDS_ERROR);
  }
  const live = await findLiveOrderForVehicle(
    tx,
    tenantId,
    siteId,
    vehicleId,
    false,
    [order.id, ...(dto.confirmedOpenOrderIds ?? [])],
  );
  if (live) throw vehicleHasActiveOrderConflict(live);
  return vehicle;
}

/** The car's reading before this order wrote to it; undefined when that was never kept. */
function mileageBefore(order: PartyOrder): number | null | undefined {
  const snapshot = order.intake_snapshot as IntakeSnapshot | null;
  if (snapshot) return snapshot.vehicleMileage;
  const kept = order.mileage_before_intake as { mileage: number | null } | null;
  return kept?.mileage;
}

/** The reading typed for this order moves from the wrong car's record to the right one. */
async function moveMileage(
  tx: Db,
  tenantId: string,
  order: PartyOrder,
  vehicleId: string,
): Promise<void> {
  const { odometer } = order;
  if (odometer === null) return;
  const previous = mileageBefore(order);
  if (previous !== undefined) {
    await tx.vehicle.updateMany({
      where: {
        id: order.vehicle_id,
        tenant_id: tenantId,
        mileage: odometer,
      },
      data: { mileage: previous },
    });
  }
  await tx.vehicle.updateMany({
    where: {
      id: vehicleId,
      tenant_id: tenantId,
      OR: [{ mileage: null }, { mileage: { lt: odometer } }],
    },
    data: { mileage: odometer },
  });
}

/**
 * Taking the intake back restores the reading of the car now on the order and the payer of the customer now on it.
 * A directly accepted order has no snapshot and only keeps the new car's earlier reading.
 */
async function keptValuesData(
  tx: Db,
  tenantId: string,
  order: PartyOrder,
  customerId: string | undefined,
  vehicle: { mileage: number | null } | undefined,
): Promise<Prisma.WorkshopOrderUncheckedUpdateManyInput> {
  const snapshot = order.intake_snapshot as IntakeSnapshot | null;
  if (!snapshot) {
    return vehicle
      ? { mileage_before_intake: { mileage: vehicle.mileage } }
      : {};
  }
  const payer =
    customerId === undefined
      ? {}
      : await payerColumnsFor(
          tx,
          tenantId,
          { ...snapshot.order, customer_id: order.customer_id },
          customerId,
        );
  return {
    intake_snapshot: {
      ...snapshot,
      order: { ...snapshot.order, ...payer } as IntakeSnapshot['order'],
      ...(vehicle ? { vehicleMileage: vehicle.mileage } : {}),
    },
  };
}

/** Open callbacks of the order show the number of their customer, so they follow the correction. */
async function moveOpenStaffTasks(
  tx: Db,
  { tenantId, orderId }: OrderScope,
  previousCustomerId: string | null,
  customerId: string,
): Promise<void> {
  if (!previousCustomerId) return;
  await tx.staffTask.updateMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      customer_id: previousCustomerId,
      status: StaffTaskStatus.OPEN,
    },
    data: { customer_id: customerId },
  });
}

/** A reserved loaner is still to be handed over, so it goes to the corrected customer. */
async function moveReservedLoaner(
  tx: Db,
  { tenantId, orderId }: OrderScope,
  customerId: string,
): Promise<void> {
  await tx.loanerBooking.updateMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: 'RESERVED',
    },
    data: { customer_id: customerId },
  });
}

/** The cached order PDF names the old customer or car. */
const CLEARED_PDF = {
  pdf_storage_bucket: null,
  pdf_storage_key: null,
  pdf_generated_at: null,
  pdf_render_input: Prisma.DbNull,
} as const;

function changedParties(order: PartyOrder, dto: UpdateWorkshopOrderDto) {
  return {
    customerId:
      dto.customerId !== order.customer_id ? dto.customerId : undefined,
    vehicleId: dto.vehicleId !== order.vehicle_id ? dto.vehicleId : undefined,
  };
}

function assertPartiesChangeable(order: PartyOrder): void {
  assertOrderEditable(order);
  if (order.purpose !== WorkshopOrderPurpose.CUSTOMER_REPAIR) {
    throw new ConflictException({
      code: 'WORKSHOP_ORDER_PARTY_STOCK_PREP',
      message:
        'A stock preparation order keeps its vehicle and has no customer.',
    });
  }
}

export interface ExecutePartyChangeParams {
  services: Pick<
    WorkshopIntakeServices,
    'prisma' | 'auditService' | 'tenantContext' | 'vehicleDocuments'
  >;
  tenantId: string;
  siteId: string;
  id: string;
  dto: UpdateWorkshopOrderDto;
}

async function checkNewPayerBlock(
  tx: Db,
  params: ExecutePartyChangeParams,
  order: PartyOrder,
  data: Prisma.WorkshopOrderUncheckedUpdateManyInput,
  customerId: string,
) {
  const billTo =
    data.bill_to_customer_id === undefined
      ? order.bill_to_customer_id
      : (data.bill_to_customer_id as string | null);
  return checkPayerBlock({
    db: tx,
    tenantId: params.tenantId,
    payerId: orderPayerOf({
      customer_id: customerId,
      bill_to_customer_id: billTo,
    }).customerId,
    orderId: params.id,
    override: params.dto,
    getUser: () => params.services.tenantContext.getAuthenticatedUser(),
  });
}

type ChangedParties = ReturnType<typeof changedParties>;

/** Both sides of the history entry hold the ids of what changed. */
function partyIds(customerId?: string | null, vehicleId?: string) {
  return {
    ...(customerId !== undefined ? { customer_id: customerId } : {}),
    ...(vehicleId !== undefined ? { vehicle_id: vehicleId } : {}),
  };
}

async function partyData(
  tx: Db,
  params: ExecutePartyChangeParams,
  order: PartyOrder,
  { customerId, vehicleId }: ChangedParties,
): Promise<Prisma.WorkshopOrderUncheckedUpdateManyInput> {
  const { tenantId, siteId, dto } = params;
  const scope = { tenantId, siteId, order };
  let vehicle:
    | { mileage: number | null; owner_change_count: number }
    | undefined;
  if (vehicleId !== undefined) {
    vehicle = await assertVehicleChangeable(tx, scope, dto, vehicleId);
    await moveMileage(tx, tenantId, order, vehicleId);
  }
  const payer =
    customerId === undefined
      ? {}
      : await payerColumnsFor(tx, tenantId, order, customerId);
  return {
    ...(vehicle === undefined
      ? {}
      : {
          vehicle_id: vehicleId,
          vehicle_owner_change_count: vehicle.owner_change_count,
        }),
    ...(customerId === undefined ? {} : { customer_id: customerId }),
    ...payer,
    ...(await keptValuesData(tx, tenantId, order, customerId, vehicle)),
    ...CLEARED_PDF,
  };
}

/** What a new customer brings along: the payer block rule, the reserved loaner and open callbacks. */
async function applyNewCustomer(
  tx: Db,
  params: ExecutePartyChangeParams,
  order: PartyOrder,
  data: Prisma.WorkshopOrderUncheckedUpdateManyInput,
  customerId: string,
): Promise<void> {
  const record = await checkNewPayerBlock(tx, params, order, data, customerId);
  const { id, tenantId, services } = params;
  await record({ orderId: id, auditService: services.auditService, tx });
  await moveReservedLoaner(tx, { tenantId, orderId: id }, customerId);
  await moveOpenStaffTasks(
    tx,
    { tenantId, orderId: id },
    order.customer_id,
    customerId,
  );
}

async function writeParties(
  tx: Db,
  params: ExecutePartyChangeParams,
  order: PartyOrder,
  changed: ChangedParties,
): Promise<void> {
  const { tenantId, siteId, id, services } = params;
  const block = await findPartyBlock(tx, { tenantId, orderId: id });
  if (block) throw new ConflictException(BLOCK_ERRORS[block]);

  const data = await partyData(tx, params, order, changed);
  const { customerId, vehicleId } = changed;
  if (customerId !== undefined) {
    await applyNewCustomer(tx, params, order, data, customerId);
  }
  await tx.workshopOrder.updateMany({
    where: { id, tenant_id: tenantId, site_id: siteId },
    data,
  });
  // AUT-4909: signed repair orders block the change above; printed ones go.
  await dropPrintedRepairOrders(tx, tenantId, id);
  await services.auditService?.recordTenantMutation(
    {
      entityType: INTAKE_VALUES_AUDIT_ENTITY,
      entityId: id,
      action: AuditLogAction.UPDATE,
      source: INTAKE_VALUES_AUDIT_SOURCE,
      before: partyIds(
        customerId === undefined ? undefined : order.customer_id,
        vehicleId === undefined ? undefined : order.vehicle_id,
      ),
      after: partyIds(customerId, vehicleId),
    },
    tx,
  );
}

/** Corrects customer and/or vehicle of an order; tasks, notes and appointment stay (AUT-4030). */
export async function executePartyChange(params: ExecutePartyChangeParams) {
  const { services, tenantId, siteId, id, dto } = params;
  if (!services.auditService) {
    throw new Error('AuditService is required to change customer or vehicle');
  }
  const where = { id, tenant_id: tenantId, site_id: siteId };
  const change = (repoint?: (tx: Db) => Promise<void>) =>
    services.prisma.$transaction(async (tx) => {
      await lockWorkshopOrderForUpdate(tx, tenantId, id);
      const order = await tx.workshopOrder.findFirstOrThrow({ where });
      assertPartiesChangeable(order);
      const changed = changedParties(order, dto);
      if (changed.customerId !== undefined || changed.vehicleId !== undefined) {
        await writeParties(tx, params, order, changed);
        await repoint?.(tx);
      }
      return tx.workshopOrder.findFirstOrThrow({
        where,
        include: ORDER_WITH_INVOICE_RELATIONS,
      });
    });
  if (dto.vehicleId === undefined) return change();
  if (!services.vehicleDocuments) {
    throw new Error('VehicleDocumentService is required to change the vehicle');
  }
  // AUT-4038: the order's files follow it to the other vehicle.
  return services.vehicleDocuments.withFilesMoved(
    { tenantId, vehicleId: dto.vehicleId, workshopOrderId: id },
    change,
  );
}
