import { describe, expect, it, vi } from 'vitest';
import { WorkshopOrderStatus } from '@prisma/client';
import { DOMAIN_EVENT_TYPES } from '../domain-event-store/domain-event.constants.js';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import type { DomainEventTxClient } from '../domain-event-store/domain-event.rows.js';
import {
  appendWorkshopOrderCancelledDomainEvent,
  appendWorkshopOrderRescheduledDomainEvent,
  appendWorkshopOrderStatusChangedDomainEvent,
} from './workshop-domain-event.helpers.js';

const tx = {} as DomainEventTxClient;

function storeMock() {
  const appendInTx = vi.fn().mockResolvedValue(null);
  return {
    appendInTx,
    store: { appendInTx },
  };
}

describe('workshop order change domain events (AUT-1159)', () => {
  it('writes a status event with the two statuses', async () => {
    const { appendInTx, store } = storeMock();

    await appendWorkshopOrderStatusChangedDomainEvent(tx, store, {
      tenantId: 't-1',
      siteId: 's-1',
      orderId: 'o-1',
      fromStatus: WorkshopOrderStatus.COMPLETED,
      toStatus: WorkshopOrderStatus.INVOICED,
    });

    expect(appendInTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        tenantId: 't-1',
        siteId: 's-1',
        entityId: 'o-1',
        eventType: DOMAIN_EVENT_TYPES.workshopOrderStatusChangedV1,
        occurrenceKey: expect.stringMatching(
          /^workshop_order\.status_changed\.v1:/,
        ),
        payload: { from_status: 'COMPLETED', to_status: 'INVOICED' },
      }),
    );
  });

  it('writes one cancel event per order with the status it left', async () => {
    const { appendInTx, store } = storeMock();

    await appendWorkshopOrderCancelledDomainEvent(tx, store, {
      tenantId: 't-1',
      siteId: 's-1',
      orderId: 'o-1',
      fromStatus: WorkshopOrderStatus.SCHEDULED,
    });

    expect(appendInTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        tenantId: 't-1',
        siteId: 's-1',
        entityId: 'o-1',
        eventType: DOMAIN_EVENT_TYPES.workshopOrderCancelledV1,
        occurrenceKey: 'workshop_order.cancelled.v1:o-1',
        payload: { from_status: 'SCHEDULED' },
      }),
    );
  });

  it('keeps contact and vehicle data out of the payload (ids, status and slot only)', async () => {
    const { appendInTx, store } = storeMock();
    const start = new Date('2026-10-20T08:00:00.000Z');
    const end = new Date('2026-10-20T09:00:00.000Z');

    await appendWorkshopOrderRescheduledDomainEvent(tx, store, {
      tenantId: 't-1',
      siteId: 's-1',
      orderId: 'o-1',
      previous: { bayId: 'bay-1', startAt: null, endAt: null },
      current: { bayId: 'bay-2', startAt: start, endAt: end },
    });

    const input = appendInTx.mock.calls[0][1] as {
      payload: Record<string, Record<string, unknown>>;
    };
    expect(input.payload).toEqual({
      previous: { bay_id: 'bay-1', start_at: null, end_at: null },
      current: {
        bay_id: 'bay-2',
        start_at: start.toISOString(),
        end_at: end.toISOString(),
      },
    });
    expect(Object.keys(input.payload.current).sort()).toEqual([
      'bay_id',
      'end_at',
      'start_at',
    ]);
  });

  it('uses a fresh occurrence key per reschedule so repeated moves all commit', async () => {
    const { appendInTx, store } = storeMock();
    const slot = { bayId: 'bay-1', startAt: null, endAt: null };
    const input = {
      tenantId: 't-1',
      siteId: 's-1',
      orderId: 'o-1',
      previous: slot,
      current: slot,
    };

    await appendWorkshopOrderRescheduledDomainEvent(tx, store, input);
    await appendWorkshopOrderRescheduledDomainEvent(tx, store, input);

    const keys = appendInTx.mock.calls.map(
      (call) => (call[1] as { occurrenceKey: string }).occurrenceKey,
    );
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).toMatch(/^workshop_order\.rescheduled\.v1:/);
  });
});
