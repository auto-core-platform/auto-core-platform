import { randomUUID } from 'node:crypto';
import type {
  EstimateApprovalDecision,
  Prisma,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  DOMAIN_EVENT_SCHEMA_VERSION,
  DOMAIN_EVENT_TYPES,
} from './domain-event.constants.js';

export type DomainEventTxClient = Prisma.TransactionClient;

export type AppendDomainEventInput = {
  tenantId: string;
  siteId: string;
  entityId: string;
  eventType: string;
  occurrenceKey: string;
  occurredAt: Date;
  traceId: string;
  payload?: Prisma.InputJsonObject;
};

export function buildDomainEventOccurrenceKey(
  eventType: string,
  occurrenceId: string,
): string {
  return `${eventType}:${occurrenceId}`;
}

export function buildDomainEventRow(
  input: AppendDomainEventInput,
): Prisma.DomainEventUncheckedCreateInput {
  return {
    id: randomUUID(),
    event_type: input.eventType,
    schema_version: DOMAIN_EVENT_SCHEMA_VERSION,
    tenant_id: input.tenantId,
    site_id: input.siteId,
    entity_id: input.entityId,
    occurred_at: input.occurredAt,
    trace_id: input.traceId,
    occurrence_key: input.occurrenceKey,
    payload: input.payload ?? undefined,
  };
}

export function buildWorkshopOrderScheduledPayload(): Prisma.InputJsonObject {
  return {};
}

export function buildWorkshopEstimateDecidedPayload(input: {
  estimateVersionId: string;
  decision: EstimateApprovalDecision;
}): Prisma.InputJsonObject {
  return {
    estimate_version_id: input.estimateVersionId,
    decision: input.decision,
  };
}

export function buildWorkshopOrderReadyPayload(input: {
  occurrenceId: string;
  outboxId: string | null;
  resend: boolean;
}): Prisma.InputJsonObject {
  return {
    occurrence_id: input.occurrenceId,
    outbox_id: input.outboxId,
    resend: input.resend,
  };
}

export function workshopOrderScheduledOccurrenceKey(orderId: string): string {
  return buildDomainEventOccurrenceKey(
    DOMAIN_EVENT_TYPES.workshopOrderScheduledV1,
    orderId,
  );
}

export function workshopEstimateDecidedOccurrenceKey(
  approvalId: string,
): string {
  return buildDomainEventOccurrenceKey(
    DOMAIN_EVENT_TYPES.workshopEstimateDecidedV1,
    approvalId,
  );
}

export function workshopOrderReadyOccurrenceKey(occurrenceId: string): string {
  return buildDomainEventOccurrenceKey(
    DOMAIN_EVENT_TYPES.workshopOrderReadyV1,
    occurrenceId,
  );
}

/** Ids and status only: no customer, vehicle or address data reaches a webhook body (ADR-0042 section 10). */
export function buildWorkshopOrderStatusChangedPayload(input: {
  fromStatus: WorkshopOrderStatus;
  toStatus: WorkshopOrderStatus;
}): Prisma.InputJsonObject {
  return { from_status: input.fromStatus, to_status: input.toStatus };
}

export type WorkshopOrderSlot = {
  bayId: string | null;
  startAt: Date | null;
  endAt: Date | null;
};

function slotJson(slot: WorkshopOrderSlot) {
  return {
    bay_id: slot.bayId,
    start_at: slot.startAt?.toISOString() ?? null,
    end_at: slot.endAt?.toISOString() ?? null,
  };
}

/** Previous and new slot (bay id and times) only. */
export function buildWorkshopOrderRescheduledPayload(input: {
  previous: WorkshopOrderSlot;
  current: WorkshopOrderSlot;
}): Prisma.InputJsonObject {
  return {
    previous: slotJson(input.previous),
    current: slotJson(input.current),
  };
}

/** A status can recur (a new task reopens a completed order), so every change gets its own id. */
export function workshopOrderStatusChangedOccurrenceKey(
  changeId: string,
): string {
  return buildDomainEventOccurrenceKey(
    DOMAIN_EVENT_TYPES.workshopOrderStatusChangedV1,
    changeId,
  );
}

export function workshopOrderRescheduledOccurrenceKey(
  rescheduleId: string,
): string {
  return buildDomainEventOccurrenceKey(
    DOMAIN_EVENT_TYPES.workshopOrderRescheduledV1,
    rescheduleId,
  );
}

/** The status the order left; the envelope carries the order id. */
export function buildWorkshopOrderCancelledPayload(input: {
  fromStatus: WorkshopOrderStatus;
}): Prisma.InputJsonObject {
  return { from_status: input.fromStatus };
}

/** AUT-4028: a cancellation that was taken back can happen again; each round gets its own key. */
export function workshopOrderCancelledOccurrenceKey(
  orderId: string,
  round = 0,
): string {
  return buildDomainEventOccurrenceKey(
    DOMAIN_EVENT_TYPES.workshopOrderCancelledV1,
    round > 0 ? `${orderId}:${round}` : orderId,
  );
}
