import { BadRequestException } from '@nestjs/common';
import {
  AMOUNT_FIELDS,
  UNIT_PRICE_FIELDS,
} from './agent-proposal-financials.js';

/** Priority matches the executor: `workshop_order_id` wins over `order_id`. */
export const WORKSHOP_ORDER_ID_KEYS = [
  'workshop_order_id',
  'order_id',
  'workshopOrderId',
  'orderId',
] as const;

/** Order keys the executor actually reads. */
const EXECUTOR_ORDER_ID_KEYS = ['workshop_order_id', 'order_id'] as const;
/** Price keys the executor actually reads (`unitPriceCents` is not one). */
const EXECUTOR_PRICE_KEYS = ['unit_price_cents', 'unit_price', 'unitPrice'];

export function isPlainRecord(
  value: unknown,
): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isWorkshopOrderLineAction(actionType: string): boolean {
  return (
    actionType === 'workshop_order.add_line' ||
    actionType === 'workshop_order.propose_line'
  );
}

export function resolveWorkshopOrderId(
  actionType: string,
  payload: Record<string, unknown>,
): string | null {
  if (
    actionType === 'workshop_order.mechanic_finding' &&
    typeof payload.workshop_order_id === 'string'
  ) {
    return payload.workshop_order_id;
  }
  if (!isWorkshopOrderLineAction(actionType)) {
    return null;
  }
  for (const key of WORKSHOP_ORDER_ID_KEYS) {
    const value = payload[key];
    if (typeof value === 'string' && value.length > 0) {
      return value;
    }
  }
  return null;
}

export function getOriginatingAgentId(payload: unknown): string | undefined {
  if (!isPlainRecord(payload)) {
    return undefined;
  }
  const agentId = payload.agent_id ?? payload.agentId;
  return typeof agentId === 'string' && agentId.length > 0
    ? agentId
    : undefined;
}

/** Site the workshop-order simulation ran in, read from the stored preview. */
export function readExecutionSiteId(preview: unknown): string | undefined {
  const executionContext = isPlainRecord(preview)
    ? preview.execution_context
    : undefined;
  if (!isPlainRecord(executionContext)) {
    return undefined;
  }
  return typeof executionContext.site_id === 'string'
    ? executionContext.site_id
    : undefined;
}

/**
 * Rejects add_line/propose_line payloads whose price or target order could be
 * read differently by policy/summary and by the executor that writes the line.
 */
export function assertUnambiguousAddLinePayload(
  payload: Record<string, unknown>,
): void {
  assertUnambiguousOrderId(payload);
  const lineItem = payload.line_item;
  const line = isPlainRecord(lineItem) ? lineItem : payload;
  assertUnambiguousPrice({ ...payload, ...line }, line);
}

function assertUnambiguousOrderId(payload: Record<string, unknown>): void {
  const values = new Set<string>();
  for (const key of WORKSHOP_ORDER_ID_KEYS) {
    const value = payload[key];
    if (typeof value === 'string' && value.length > 0) {
      values.add(value);
    }
  }
  if (values.size > 1) {
    throw new BadRequestException(
      'Payload carries conflicting workshop order ids',
    );
  }
  const readable = EXECUTOR_ORDER_ID_KEYS.some(
    (key) => typeof payload[key] === 'string' && payload[key] !== '',
  );
  if (values.size === 1 && !readable) {
    throw new BadRequestException(
      'Payload must carry the workshop order id as workshop_order_id or order_id',
    );
  }
}

function assertUnambiguousPrice(
  merged: Record<string, unknown>,
  line: Record<string, unknown>,
): void {
  const prices: number[] = [];
  for (const [key, divisor] of UNIT_PRICE_FIELDS) {
    const value = merged[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new BadRequestException(
        'Line item unit_price must be a valid number',
      );
    }
    prices.push(value / divisor);
  }
  if (Math.max(...prices) - Math.min(...prices) > 0.01) {
    throw new BadRequestException(
      'Payload carries conflicting unit price fields',
    );
  }
  const hasMoney =
    prices.length > 0 ||
    AMOUNT_FIELDS.some(([key]) => merged[key] !== undefined);
  const readable = EXECUTOR_PRICE_KEYS.some((key) => line[key] !== undefined);
  if (hasMoney && !readable) {
    throw new BadRequestException(
      'Line item price must be given as unit_price or unit_price_cents',
    );
  }
}
