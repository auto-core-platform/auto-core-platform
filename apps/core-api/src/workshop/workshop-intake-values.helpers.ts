import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  AuditLogAction,
  WorkshopCheckInStatus,
  type Prisma,
} from '@prisma/client';
import type { UpdateWorkshopOrderDto } from './dto/update-workshop-order.dto.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';
import { lockWorkshopOrderForUpdate } from './workshop-check-in-lock.helpers.js';
import { ORDER_WITH_INVOICE_RELATIONS } from './workshop-intake-query.helpers.js';
import { findLastKnownOdometer } from './workshop-odometer.helpers.js';
import { assertOrderEditable } from './workshop-order.helpers.js';
import {
  assertOrderFieldsNotStale,
  expectedFieldsWhere,
} from './workshop-order-field-conflict.helpers.js';
import { dropPrintedRepairOrders } from './workshop-order-payer.helpers.js';

/** Audit rows that make up the order's history of the values taken at intake (AUT-3909). */
export const INTAKE_VALUES_AUDIT_ENTITY = 'WorkshopOrder';
export const INTAKE_VALUES_AUDIT_SOURCE = 'workshop-order-intake-values';

/** API field name to column, in the order the history lists them. */
export const INTAKE_VALUE_COLUMNS = {
  callbackPhone: 'callback_phone',
  approvalLimitCents: 'approval_limit_cents',
  odometer: 'odometer',
  fuelLevel: 'fuel_level',
  keyTag: 'key_tag',
} as const;

export type IntakeValueField = keyof typeof INTAKE_VALUE_COLUMNS;

type IntakeValues = {
  callback_phone: string | null;
  approval_limit_cents: number | null;
  odometer: number | null;
  fuel_level: number | null;
  key_tag: string | null;
};

const FIELDS = Object.keys(INTAKE_VALUE_COLUMNS) as IntakeValueField[];

export function hasIntakeValueFields(dto: UpdateWorkshopOrderDto): boolean {
  return FIELDS.some((field) => dto[field] !== undefined);
}

/** Columns to write for the sent values; a blank phone number clears it. */
export function intakeValuesData(
  dto: UpdateWorkshopOrderDto,
): Partial<IntakeValues> {
  return {
    ...(dto.callbackPhone !== undefined
      ? { callback_phone: dto.callbackPhone?.trim() || null }
      : {}),
    ...(dto.approvalLimitCents !== undefined
      ? { approval_limit_cents: dto.approvalLimitCents }
      : {}),
    ...(dto.odometer !== undefined ? { odometer: dto.odometer } : {}),
    ...(dto.fuelLevel !== undefined ? { fuel_level: dto.fuelLevel } : {}),
    ...(dto.keyTag !== undefined
      ? { key_tag: dto.keyTag?.trim() || null }
      : {}),
  };
}

/** Old and new value of every column that really changes. */
export function changedIntakeValues(
  current: IntakeValues,
  data: Partial<IntakeValues>,
) {
  const columns = (Object.keys(data) as Array<keyof IntakeValues>).filter(
    (column) => data[column] !== current[column],
  );
  return {
    columns,
    before: Object.fromEntries(
      columns.map((column) => [column, current[column]]),
    ),
    after: Object.fromEntries(columns.map((column) => [column, data[column]])),
  };
}

async function assertOdometerNotLower(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string; vehicleId: string },
  current: number | null,
  dto: UpdateWorkshopOrderDto,
): Promise<void> {
  if (dto.odometer === undefined || dto.confirmLowerOdometer) return;
  const last = await findLastKnownOdometer(
    tx,
    scope.tenantId,
    scope.siteId,
    scope.vehicleId,
  );
  const reference = Math.max(current ?? 0, last.odometer ?? 0);
  if (dto.odometer < reference) {
    throw new ConflictException({
      code: 'WORKSHOP_ORDER_ODOMETER_LOWER',
      message:
        'The odometer is below the last known reading; confirm to proceed.',
      lastOdometer: String(reference),
    });
  }
}

/** The vehicle record follows a corrected reading that came from this order, or a higher one. */
async function correctVehicleMileage(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; vehicleId: string },
  previous: number | null,
  next: number,
): Promise<void> {
  await tx.vehicle.updateMany({
    where: {
      id: scope.vehicleId,
      tenant_id: scope.tenantId,
      OR: [
        { mileage: null },
        { mileage: { lt: next } },
        ...(previous === null ? [] : [{ mileage: previous }]),
      ],
    },
    data: { mileage: next },
  });
}

/**
 * Signing the Annahme writes the draft's km and fuel to the order (AUT-3904), so an unsigned draft follows a
 * correction, as it does for the key tag (AUT-4041); the revision moves so an open Annahme reloads. Signed protocols are never touched.
 */
async function correctDraftCheckIn(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; orderId: string },
  columns: Array<keyof IntakeValues>,
  data: Partial<IntakeValues>,
): Promise<void> {
  const reading = {
    ...(columns.includes('odometer') ? { odometer: data.odometer } : {}),
    ...(columns.includes('fuel_level') ? { fuel_level: data.fuel_level } : {}),
    ...(columns.includes('key_tag') ? { key_tag: data.key_tag ?? '' } : {}),
  };
  if (Object.keys(reading).length === 0) return;
  await tx.workshopCheckIn.updateMany({
    where: {
      tenant_id: scope.tenantId,
      workshop_order_id: scope.orderId,
      status: WorkshopCheckInStatus.DRAFT,
    },
    data: { ...reading, revision: { increment: 1 } },
  });
}

export interface ExecuteIntakeValuesUpdateParams {
  services: Pick<WorkshopIntakeServices, 'prisma' | 'auditService'>;
  tenantId: string;
  siteId: string;
  id: string;
  dto: UpdateWorkshopOrderDto;
  /** The other plain fields sent with the same request. */
  otherData: Prisma.WorkshopOrderUncheckedUpdateManyInput;
  /** A bay, mechanic, window or site change in the same request. */
  movesOrder: boolean;
}

/** Writes intake values together with their history entry, under the order lock. */
export async function executeIntakeValuesUpdate(
  params: ExecuteIntakeValuesUpdateParams,
) {
  const { services, tenantId, siteId, id, dto, otherData, movesOrder } = params;
  if (movesOrder) {
    throw new BadRequestException({
      code: 'WORKSHOP_ORDER_INTAKE_VALUES_SEPARATE',
      message:
        'Change callback number, approval limit, odometer, fuel level and key tag in a request of their own.',
    });
  }
  const { auditService } = services;
  if (!auditService) {
    throw new Error('AuditService is required to change intake values');
  }
  const where = { id, tenant_id: tenantId, site_id: siteId };
  return services.prisma.$transaction(async (tx) => {
    await lockWorkshopOrderForUpdate(tx, tenantId, id);
    const current = await tx.workshopOrder.findFirstOrThrow({ where });
    assertOrderEditable(current);
    const data = intakeValuesData(dto);
    const { columns, before, after } = changedIntakeValues(current, data);
    const scope = { tenantId, siteId, vehicleId: current.vehicle_id };
    await assertOdometerNotLower(tx, scope, current.odometer, dto);
    const written = await tx.workshopOrder.updateMany({
      where: { ...where, ...expectedFieldsWhere(dto) },
      data: { ...otherData, ...data },
    });
    // Locked and found above, so only an outdated known value matches no row (AUT-4018).
    if (written.count === 0) {
      await assertOrderFieldsNotStale(tx, { id, tenantId, siteId }, dto);
    }
    if (dto.billToCustomerId !== undefined) {
      await dropPrintedRepairOrders(tx, tenantId, id);
    }
    if (columns.includes('odometer') && dto.odometer !== undefined) {
      await correctVehicleMileage(tx, scope, current.odometer, dto.odometer);
    }
    await correctDraftCheckIn(tx, { tenantId, orderId: id }, columns, data);
    if (columns.length > 0) {
      await auditService.recordTenantMutation(
        {
          entityType: INTAKE_VALUES_AUDIT_ENTITY,
          entityId: id,
          action: AuditLogAction.UPDATE,
          source: INTAKE_VALUES_AUDIT_SOURCE,
          before,
          after,
        },
        tx,
      );
    }
    return tx.workshopOrder.findFirstOrThrow({
      where,
      include: ORDER_WITH_INVOICE_RELATIONS,
    });
  });
}
