import { randomUUID } from 'node:crypto';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { lineItemCreatedAt } from '../workshop/workshop-line-item-order.js';
import { partExecutionStatusForNewLine } from '../workshop/workshop-line-item-type.helpers.js';
import {
  ApplyRowStaleError,
  ImportRowDomainError,
} from './import-apply.errors.js';
import type {
  OrderLineContext,
  TargetTask,
} from './open-workshop-order-import.apply-line-context.js';
import {
  assertPayers,
  checkSplitInvoicing,
} from './open-workshop-order-import.payer.js';
import { assertTaxRateAllowed } from './open-workshop-order-import.tax.js';
import {
  isDeductionRow,
  lineMappingKey,
  type OpenOrderLinePayload,
} from './open-workshop-order-import.types.js';

const DEFAULT_FEE_NUMBER = 'FEE';

/** One checked line, ready to be written together with the others of its order. */
export type LineWrite = {
  payload: OpenOrderLinePayload;
  taskId: string;
  mappingKeys: string[];
  /** Null for a text: ACP has no text line, it joins the notes of the task. */
  line: Prisma.WorkshopTaskLineItemCreateManyInput | null;
};

/** The file gives hours, and `standard_aw` of a workshop line holds hours too (AUT-1917), not work units. */
function laborData(payload: OpenOrderLinePayload, context: OrderLineContext) {
  const base = {
    type: WorkshopLineItemType.LABOR,
    standard_aw: new Prisma.Decimal(payload.quantity).toDecimalPlaces(2),
  };
  if (!payload.labor_operation_id) {
    return { ...base, item_no: payload.labor_operation_external_id ?? '' };
  }
  const operation = context.operations.get(payload.labor_operation_id);
  if (!operation) throw new ApplyRowStaleError();
  return {
    ...base,
    item_no: operation.code,
    labor_operation_id: operation.id,
    internal_cost_rate: operation.internal_cost,
  };
}

function partData(payload: OpenOrderLinePayload, context: OrderLineContext) {
  const type = WorkshopLineItemType.PART;
  if (!payload.catalog_item_id) {
    return { type, item_no: payload.part_external_id ?? '' };
  }
  const part = context.parts.get(payload.catalog_item_id);
  if (!part) throw new ApplyRowStaleError();
  return { type, item_no: part.sku, catalog_item_id: part.id };
}

/** Number, catalog link and labor values of the line, per kind. */
function kindData(payload: OpenOrderLinePayload, context: OrderLineContext) {
  switch (payload.line_kind) {
    case 'LABOR':
      return laborData(payload, context);
    case 'PART':
      return partData(payload, context);
    default:
      return {
        type: WorkshopLineItemType.FEE,
        item_no: payload.external_service_reference ?? DEFAULT_FEE_NUMBER,
      };
  }
}

/** AUT-4378: the file has no reason column, so the text of the old system is the reason. */
function deductionData(
  payload: OpenOrderLinePayload,
  context: OrderLineContext,
) {
  return isDeductionRow(payload)
    ? {
        deduction_reason: payload.description,
        revenue_group_name: context.deductionAccount,
      }
    : {};
}

/** A part issued before the cutover is used up; a partly issued line goes on to the pick list for the rest. */
function executionStatus(
  type: WorkshopLineItemType,
  payload: OpenOrderLinePayload,
): WorkshopPartLineExecutionStatus | null {
  return payload.issued !== null &&
    new Prisma.Decimal(payload.issued).gte(payload.quantity)
    ? WorkshopPartLineExecutionStatus.CONSUMED
    : partExecutionStatusForNewLine(type, payload.catalog_item_id);
}

/** The checks of the preview, repeated because order, settings or catalog can have changed since. */
function checkTarget(
  payload: OpenOrderLinePayload,
  context: OrderLineContext,
): TargetTask {
  const task = context.tasks.get(payload.task_external_id);
  if (!task?.order.open) throw new ApplyRowStaleError();
  assertPayers(
    task.order,
    payload.payers.map((payer) => ({
      ...payer,
      cost_bearer: payer.cost_bearer ?? task.cost_bearer,
    })),
    context.payers,
  );
  const [split] = payload.cost_bearer
    ? checkSplitInvoicing(payload.cost_bearer, context.payers)
    : [];
  if (split) throw new ImportRowDomainError(split.code, split.message);
  assertTaxRateAllowed(payload, task.order.tax_country);
  return task;
}

export function buildLineWrite(
  tenantId: string,
  payload: OpenOrderLinePayload,
  context: OrderLineContext,
): LineWrite {
  const task = checkTarget(payload, context);
  const write = {
    payload,
    taskId: task.id,
    mappingKeys: payload.member_external_ids.map(lineMappingKey),
  };
  if (payload.line_kind === 'TEXT') return { ...write, line: null };
  const kind = kindData(payload, context);
  return {
    ...write,
    line: {
      ...kind,
      ...deductionData(payload, context),
      id: randomUUID(),
      tenant_id: tenantId,
      workshop_task_id: task.id,
      description: payload.description,
      quantity: payload.quantity,
      price_source: 'MANUAL',
      unit_price: payload.unit_price,
      tax_rate: payload.tax_rate,
      cost_bearer: payload.cost_bearer,
      customer_share_pct: payload.customer_share_pct,
      part_execution_status: executionStatus(kind.type, payload),
      createdAt: lineItemCreatedAt(task.createdAt, payload.position),
    },
  };
}

/**
 * What left the shelf before the opening stock was counted: an issued slice without a ledger row, so the part counts
 * as used and stock is not reduced a second time.
 */
export function issuedBeforeCutover(
  tenantId: string,
  { line, payload }: LineWrite,
): Prisma.PartsReservationCreateManyInput[] {
  if (!line?.id || payload.issued === null) return [];
  const quantity = new Prisma.Decimal(payload.issued);
  return [
    {
      tenant_id: tenantId,
      workshop_task_line_item_id: line.id,
      kind: PartsReservationKind.ON_HAND,
      status: PartsReservationStatus.FULFILLED,
      quantity,
      quantity_received: quantity,
      quantity_consumed: quantity,
    },
  ];
}
