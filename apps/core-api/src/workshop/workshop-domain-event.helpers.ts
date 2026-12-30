import { randomUUID } from 'node:crypto';
import type {
  EstimateApprovalDecision,
  WorkshopOrderStatus,
} from '@prisma/client';
import type {
  AppendedDomainEvent,
  DomainEventStoreService,
} from '../domain-event-store/domain-event-store.service.js';
import { DOMAIN_EVENT_TYPES } from '../domain-event-store/domain-event.constants.js';
import {
  buildWorkshopEstimateDecidedPayload,
  buildWorkshopOrderCancelledPayload,
  buildWorkshopOrderReadyPayload,
  buildWorkshopOrderRescheduledPayload,
  buildWorkshopOrderScheduledPayload,
  buildWorkshopOrderStatusChangedPayload,
  type WorkshopOrderSlot,
  type DomainEventTxClient,
  workshopEstimateDecidedOccurrenceKey,
  workshopOrderCancelledOccurrenceKey,
  workshopOrderReadyOccurrenceKey,
  workshopOrderRescheduledOccurrenceKey,
  workshopOrderStatusChangedOccurrenceKey,
  workshopOrderScheduledOccurrenceKey,
} from '../domain-event-store/domain-event.rows.js';

export async function appendWorkshopOrderScheduledDomainEvent(
  tx: DomainEventTxClient,
  store: DomainEventStoreService,
  input: {
    tenantId: string;
    siteId: string;
    orderId: string;
    occurredAt: Date;
    traceId: string;
  },
): Promise<void> {
  await store.appendInTx(tx, {
    tenantId: input.tenantId,
    siteId: input.siteId,
    entityId: input.orderId,
    eventType: DOMAIN_EVENT_TYPES.workshopOrderScheduledV1,
    occurrenceKey: workshopOrderScheduledOccurrenceKey(input.orderId),
    occurredAt: input.occurredAt,
    traceId: input.traceId,
    payload: buildWorkshopOrderScheduledPayload(),
  });
}

export async function appendWorkshopEstimateDecidedDomainEvent(
  tx: DomainEventTxClient,
  store: DomainEventStoreService,
  input: {
    tenantId: string;
    siteId: string;
    workshopOrderId: string;
    approvalId: string;
    versionId: string;
    decision: EstimateApprovalDecision;
    occurredAt: Date;
    traceId: string;
  },
): Promise<AppendedDomainEvent | null> {
  return store.appendInTx(tx, {
    tenantId: input.tenantId,
    siteId: input.siteId,
    entityId: input.workshopOrderId,
    eventType: DOMAIN_EVENT_TYPES.workshopEstimateDecidedV1,
    occurrenceKey: workshopEstimateDecidedOccurrenceKey(input.approvalId),
    occurredAt: input.occurredAt,
    traceId: input.traceId,
    payload: buildWorkshopEstimateDecidedPayload({
      estimateVersionId: input.versionId,
      decision: input.decision,
    }),
  });
}

export async function appendWorkshopOrderReadyDomainEvent(
  tx: DomainEventTxClient,
  store: DomainEventStoreService,
  input: {
    tenantId: string;
    siteId: string;
    workshopOrderId: string;
    occurrenceId: string;
    outboxId: string | null;
    resend: boolean;
    occurredAt: Date;
    traceId: string;
  },
): Promise<void> {
  await store.appendInTx(tx, {
    tenantId: input.tenantId,
    siteId: input.siteId,
    entityId: input.workshopOrderId,
    eventType: DOMAIN_EVENT_TYPES.workshopOrderReadyV1,
    occurrenceKey: workshopOrderReadyOccurrenceKey(input.occurrenceId),
    occurredAt: input.occurredAt,
    traceId: input.traceId,
    payload: buildWorkshopOrderReadyPayload({
      occurrenceId: input.occurrenceId,
      outboxId: input.outboxId,
      resend: input.resend,
    }),
  });
}

export async function appendWorkshopOrderStatusChangedDomainEvent(
  tx: DomainEventTxClient,
  store: DomainEventStoreService,
  input: {
    tenantId: string;
    siteId: string;
    orderId: string;
    fromStatus: WorkshopOrderStatus;
    toStatus: WorkshopOrderStatus;
    occurredAt?: Date;
    traceId?: string;
  },
): Promise<void> {
  await store.appendInTx(tx, {
    tenantId: input.tenantId,
    siteId: input.siteId,
    entityId: input.orderId,
    eventType: DOMAIN_EVENT_TYPES.workshopOrderStatusChangedV1,
    occurrenceKey: workshopOrderStatusChangedOccurrenceKey(randomUUID()),
    occurredAt: input.occurredAt ?? new Date(),
    traceId: input.traceId ?? randomUUID(),
    payload: buildWorkshopOrderStatusChangedPayload({
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
    }),
  });
}

export async function appendWorkshopOrderRescheduledDomainEvent(
  tx: DomainEventTxClient,
  store: DomainEventStoreService,
  input: {
    tenantId: string;
    siteId: string;
    orderId: string;
    previous: WorkshopOrderSlot;
    current: WorkshopOrderSlot;
    occurredAt?: Date;
    traceId?: string;
  },
): Promise<void> {
  const rescheduleId = randomUUID();
  await store.appendInTx(tx, {
    tenantId: input.tenantId,
    siteId: input.siteId,
    entityId: input.orderId,
    eventType: DOMAIN_EVENT_TYPES.workshopOrderRescheduledV1,
    occurrenceKey: workshopOrderRescheduledOccurrenceKey(rescheduleId),
    occurredAt: input.occurredAt ?? new Date(),
    traceId: input.traceId ?? randomUUID(),
    payload: buildWorkshopOrderRescheduledPayload({
      previous: input.previous,
      current: input.current,
    }),
  });
}

function sameSlot(a: WorkshopOrderSlot, b: WorkshopOrderSlot): boolean {
  return (
    a.bayId === b.bayId &&
    a.startAt?.getTime() === b.startAt?.getTime() &&
    a.endAt?.getTime() === b.endAt?.getTime()
  );
}

/** Writes the reschedule event only when bay or window really changed (a mechanic-only change is none). */
export async function appendWorkshopOrderRescheduledIfMoved(
  tx: DomainEventTxClient,
  store: DomainEventStoreService,
  input: Parameters<typeof appendWorkshopOrderRescheduledDomainEvent>[2],
): Promise<void> {
  if (!sameSlot(input.previous, input.current)) {
    await appendWorkshopOrderRescheduledDomainEvent(tx, store, input);
  }
}

/** domain_events.site_id is required: an order without a site changes status silently. */
export async function appendWorkshopOrderStatusChangedIfSited(
  tx: DomainEventTxClient,
  store: DomainEventStoreService,
  input: Omit<
    Parameters<typeof appendWorkshopOrderStatusChangedDomainEvent>[2],
    'siteId'
  > & { siteId: string | null | undefined },
): Promise<void> {
  if (input.siteId) {
    await appendWorkshopOrderStatusChangedDomainEvent(tx, store, {
      ...input,
      siteId: input.siteId,
    });
  }
}

export async function appendWorkshopOrderCancelledDomainEvent(
  tx: DomainEventTxClient,
  store: DomainEventStoreService,
  input: {
    tenantId: string;
    siteId: string;
    orderId: string;
    fromStatus: WorkshopOrderStatus;
    round?: number;
    occurredAt?: Date;
    traceId?: string;
  },
): Promise<void> {
  await store.appendInTx(tx, {
    tenantId: input.tenantId,
    siteId: input.siteId,
    entityId: input.orderId,
    eventType: DOMAIN_EVENT_TYPES.workshopOrderCancelledV1,
    occurrenceKey: workshopOrderCancelledOccurrenceKey(
      input.orderId,
      input.round,
    ),
    occurredAt: input.occurredAt ?? new Date(),
    traceId: input.traceId ?? randomUUID(),
    payload: buildWorkshopOrderCancelledPayload({
      fromStatus: input.fromStatus,
    }),
  });
}
