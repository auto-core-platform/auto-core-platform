import { ConflictException } from '@nestjs/common';
import { resolveOrderPayer } from '../invoices/payer/order-payer.js';
import {
  ImportEntityType,
  ImportRowAction,
  WorkshopOrderPurpose,
  type Prisma,
} from '@prisma/client';
import { assertCustomerNotBlocked } from '../customer/customer-block.helpers.js';
import { checkPayerBlock } from '../workshop/workshop-payer-block.helpers.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import type { CreateWorkshopOrderDto } from '../workshop/dto/create-workshop-order.dto.js';
import { createEstimateForOrderInTx } from '../workshop/workshop-estimate-create.command.js';
import {
  assertNoLiveOrderForVehicle,
  insertWorkshopOrder,
} from '../workshop/workshop-intake-insert.helpers.js';
import { generateNextWorkshopOrderNumber } from '../workshop/workshop-intake-number.helpers.js';
import { assertNoLiveOrderOnDays } from '../workshop/workshop-intake-scheduled.helpers.js';
import { advanceVehicleMileage } from '../workshop/workshop-odometer.helpers.js';
import {
  ApplyRowStaleError,
  ImportRowDomainError,
} from './import-apply.errors.js';
import type { ImportApplyRow } from './import-type-handler.js';
import { applyLinesOfOrder } from './open-workshop-order-import.apply-order-lines.js';
import { applyOpenOrderTask } from './open-workshop-order-import.apply-task.js';
import { clashIssue } from './open-workshop-order-import.order-plan.js';
import { loadEmptyImports } from './open-workshop-order-import.parents.js';
import { releaseCancelledOrder } from './open-workshop-order-import.replace.js';
import {
  recordCreated,
  type OpenOrderApplyContext,
} from './open-workshop-order-import.record.js';
import {
  orderNumberMappingKey,
  type OpenOrderLinePayload,
  type OpenOrderPayload,
  type OpenOrderTaskRow,
} from './open-workshop-order-import.types.js';

const SOURCE_STATUS_TEXT: Record<string, string> = {
  OPEN: 'offen',
  PLANNED: 'geplant',
  IN_PROGRESS: 'in Arbeit',
  COMPLETED_NOT_INVOICED: 'fertig, nicht verrechnet',
};

/** What the old system knew and ACP has no field for, as a note for the advisor. */
export function orderNotes(payload: OpenOrderPayload): string {
  const [year, month, day] = payload.original_order_date.split('-');
  const status =
    SOURCE_STATUS_TEXT[payload.source_status] ?? payload.source_status;
  const references: Array<[string, string | null]> = [
    ['Bestellnummer', payload.purchase_order_no],
    ['Kostenstelle', payload.cost_centre],
    ['Fahrerreferenz', payload.driver_reference],
  ];
  return [
    `Aus dem Vorsystem übernommen: ${payload.original_order_no} vom ${day}.${month}.${year}, Stand: ${status}`,
    ...references
      .filter(([, value]) => value)
      .map(([label, value]) => `${label}: ${value}`),
  ].join('\n');
}

/** The orders of the vehicle this job has written itself: both orders of a file are taken over. */
async function ordersOfThisJob(
  tx: Prisma.TransactionClient,
  ctx: OpenOrderApplyContext,
  siteId: string,
  vehicleId: string,
): Promise<string[]> {
  const orders = await tx.workshopOrder.findMany({
    where: { tenant_id: ctx.tenantId, site_id: siteId, vehicle_id: vehicleId },
    select: { id: true },
  });
  const own = await tx.externalIdMapping.findMany({
    where: {
      tenant_id: ctx.tenantId,
      entity_type: ImportEntityType.OPEN_WORKSHOP_ORDER,
      first_seen_import_job_id: ctx.job.id,
      entity_id: { in: orders.map((order) => order.id) },
    },
    select: { entity_id: true },
  });
  return own.map((mapping) => mapping.entity_id);
}

/**
 * AUT-4395: a second open order is fine when the preview named the first one. One that was opened in ACP since
 * still stops the row, so the same job is not entered twice unnoticed. The message is the one of the preview.
 */
async function assertNoUnseenOrder(
  tx: Prisma.TransactionClient,
  ctx: OpenOrderApplyContext,
  payload: OpenOrderPayload,
): Promise<void> {
  const { tenantId } = ctx;
  const { site_id: siteId, vehicle_id: vehicleId } = payload;
  const confirmed = [
    ...(payload.accepted_order_ids ?? []),
    ...(await ordersOfThisJob(tx, ctx, siteId, vehicleId)),
  ];
  try {
    if (payload.kind === 'SCHEDULED') {
      await assertNoLiveOrderOnDays(tx, tenantId, siteId, {
        vehicleId,
        scheduledStartAt: payload.planned_start_at ?? undefined,
        scheduledEndAt: payload.planned_end_at ?? undefined,
        confirmedOpenOrderIds: confirmed,
      });
    } else {
      await assertNoLiveOrderForVehicle(
        tx,
        tenantId,
        siteId,
        vehicleId,
        true,
        confirmed,
      );
    }
  } catch (error) {
    if (!(error instanceof ConflictException)) throw error;
    const clash = error.getResponse() as {
      orderId: string;
      orderNumber: string;
    };
    const empty = await loadEmptyImports(tx, tenantId, [clash.orderId]);
    const { code, message, params } = clashIssue({
      order_number: clash.orderNumber,
      from_file: false,
      empty_import: empty.has(clash.orderId),
    });
    throw new ImportRowDomainError(code, message, params);
  }
}

/** The checks of a new order, repeated because the data can have changed since the preview. */
async function assertOrderAllowed(
  tx: Prisma.TransactionClient,
  ctx: OpenOrderApplyContext,
  payload: OpenOrderPayload,
): Promise<void> {
  const { tenantId } = ctx;
  const { site_id: siteId } = payload;
  await lockSitesAndAssertActive(tx, tenantId, [siteId], 'FOR NO KEY UPDATE');
  const customer = await tx.customer.findFirst({
    where: { tenant_id: tenantId, id: payload.customer_id },
    select: { id: true, block_level: true, block_reason: true },
  });
  if (!customer) throw new ApplyRowStaleError();
  await assertCustomerNotBlocked({
    customer,
    action: 'ORDERS',
    targetEntityType: 'WorkshopOrder',
    targetEntityId: customer.id,
  });
  await assertNoUnseenOrder(tx, ctx, payload);
}

/** Keeps the vehicle record at the highest reading; an old order never sets it back. */
async function raiseVehicleMileage(
  tx: Prisma.TransactionClient,
  tenantId: string,
  payload: OpenOrderPayload,
): Promise<void> {
  const vehicle = await tx.vehicle.findFirst({
    where: { tenant_id: tenantId, id: payload.vehicle_id },
    select: { mileage: true },
  });
  if (!vehicle) throw new ApplyRowStaleError();
  if (
    payload.odometer_supplied &&
    payload.odometer !== null &&
    payload.odometer > (vehicle.mileage ?? 0)
  ) {
    await advanceVehicleMileage(
      tx,
      tenantId,
      payload.vehicle_id,
      payload.odometer,
    );
  }
}

function toOrderDto(payload: OpenOrderPayload): CreateWorkshopOrderDto {
  return {
    customerId: payload.customer_id,
    vehicleId: payload.vehicle_id,
    odometer: payload.odometer ?? undefined,
    fuelLevel: payload.fuel_level ?? undefined,
    reportedIssue: payload.reported_issue ?? undefined,
    notes: orderNotes(payload),
    ...(payload.kind !== 'SCHEDULED' && payload.planned_start_at
      ? {
          scheduledStartAt: payload.planned_start_at,
          scheduledEndAt: payload.planned_end_at ?? undefined,
        }
      : {}),
  };
}

/** A file that names a payer is followed; without one the payer rule of every new order applies (AUT-4623). */
async function importedPayer(
  tx: Prisma.TransactionClient,
  tenantId: string,
  payload: OpenOrderPayload,
): Promise<string | null> {
  if (payload.bill_to_external_id) {
    return payload.bill_to_customer_id;
  }
  const customer = await tx.customer.findFirst({
    where: { id: payload.customer_id, tenant_id: tenantId },
    select: { id: true, default_bill_to_customer_id: true },
  });
  const payer = await resolveOrderPayer(
    tx,
    tenantId,
    { vehicleId: payload.vehicle_id },
    customer,
  );
  return payer.billToCustomerId;
}

async function applyOpenOrder(
  tx: Prisma.TransactionClient,
  ctx: OpenOrderApplyContext,
  rowNo: number,
  payload: OpenOrderPayload,
): Promise<void> {
  const { tenantId } = ctx;
  const { site_id: siteId } = payload;
  await assertOrderAllowed(tx, ctx, payload);
  const billToCustomerId = await importedPayer(tx, tenantId, payload);
  // AUT-4624: the payer that will be billed, also one taken from the vehicle or the customer.
  await checkPayerBlock({
    db: tx,
    tenantId,
    payerId: billToCustomerId,
    customerId: payload.customer_id,
  });
  if (payload.replaces_entity_id) {
    await releaseCancelledOrder(tx, ctx, payload, payload.replaces_entity_id);
  }
  await raiseVehicleMileage(tx, tenantId, payload);
  const order = await insertWorkshopOrder({
    tx,
    tenantId,
    siteId,
    dto: toOrderDto(payload),
    purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
    booked:
      payload.kind === 'SCHEDULED'
        ? {
            // The old system's bays and staff have no ACP counterpart: the planner shows it as unassigned.
            bayId: null,
            mechanicId: null,
            start: new Date(payload.planned_start_at ?? Number.NaN),
            end: new Date(payload.planned_end_at ?? Number.NaN),
          }
        : null,
    orderNumber: await generateNextWorkshopOrderNumber(tx, tenantId),
    billToCustomerId,
    // Nobody at the workshop took this order in yet (AUT-4906).
    serviceAdvisorId: null,
  });
  if (payload.kind === 'QUOTE') {
    await createEstimateForOrderInTx(tx, { tenantId, siteId }, order.id);
  }
  await recordCreated(tx, ctx, [
    {
      rowNo,
      entity: 'WorkshopOrder',
      id: order.id,
      mappingKeys: [
        payload.external_id,
        orderNumberMappingKey(payload.external_id, payload.original_order_no),
      ],
      after: {
        order_number: order.order_number,
        status: order.status,
        original_order_no: payload.original_order_no,
        ...(payload.replaces_entity_id
          ? { replaces_order_id: payload.replaces_entity_id }
          : {}),
      },
    },
  ]);
}

/** Writes one planned order or task, or the lines of one order. Stock and the ledger are never touched. */
export async function applyOpenWorkshopOrderRow(
  tx: Prisma.TransactionClient,
  ctx: OpenOrderApplyContext,
  row: ImportApplyRow,
): Promise<void | readonly string[]> {
  if (row.action !== ImportRowAction.CREATE) return;
  const payload = row.normalized_json as unknown as
    OpenOrderPayload | OpenOrderTaskRow | OpenOrderLinePayload;
  switch (payload.row_kind) {
    case 'ORDER':
      return applyOpenOrder(tx, ctx, row.row_no, payload);
    case 'TASK':
      return applyOpenOrderTask(tx, ctx, row.row_no, payload);
    case 'LINE':
      if (!payload.order_id) throw new ApplyRowStaleError();
      return applyLinesOfOrder(tx, ctx, row, payload.order_id);
  }
}
