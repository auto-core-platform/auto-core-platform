import { describe, expect, it, vi } from 'vitest';
import { WorkshopOrderPurpose, WorkshopOrderStatus } from '@prisma/client';
import { executeCancelWorkshopOrder } from './workshop-order-cancel.helpers.js';
import { tryPromoteScheduledOrder } from './workshop-intake-insert.helpers.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';
import type { CreateWorkshopOrderDto } from './dto/create-workshop-order.dto.js';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';

describe('open reschedule notice is cleared when the order leaves SCHEDULED (AUT-2649)', () => {
  it('clears the marker when a scheduled order is taken over', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = {
      vehicle: { findFirst: vi.fn().mockResolvedValue({ mileage: 100 }) },
      workshopTaskLineItem: { findMany: vi.fn().mockResolvedValue([]) },
      workshopOrder: {
        updateMany,
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'wo-1',
            scheduled_start_at: new Date('2026-12-14T08:00:00Z'),
          },
        ]),
        findFirst: vi.fn().mockResolvedValue({ id: 'wo-1' }),
      },
    };

    await tryPromoteScheduledOrder(
      tx as never,
      't-1',
      's-1',
      { vehicleId: 'v-1', scheduledOrderId: 'wo-1', reportedIssue: 'x' },
      { appendInTx: vi.fn() },
    );

    expect(updateMany.mock.calls[0][0].data).toMatchObject({
      status: WorkshopOrderStatus.INTAKE,
      reschedule_notice_from_start_at: null,
    });
  });

  it('clears the marker when a scheduled order is cancelled', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = {
      workshopOrder: {
        updateMany,
        findFirstOrThrow: vi.fn().mockResolvedValue({ id: 'wo-1' }),
      },
      workshopTask: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
      },
      laborEntry: { findFirst: vi.fn().mockResolvedValue(null) },
      invoice: { findFirst: vi.fn().mockResolvedValue(null) },
      partsReservation: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      loanerBooking: { findFirst: vi.fn().mockResolvedValue(null) },
      vehicleNotice: { findMany: vi.fn().mockResolvedValue([]) },
      workshopEstimateVersion: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const services = {
      tenantContext: {
        getTenantId: vi.fn().mockResolvedValue('t-1'),
        getAuthenticatedUser: vi.fn().mockReturnValue({ role: 'ADMIN' }),
      },
      siteContext: {
        getSiteId: vi.fn().mockResolvedValue('s-1'),
        listAuthorizedSiteIds: vi.fn().mockResolvedValue(['s-1']),
      },
      prisma: {
        workshopEstimateVersion: tx.workshopEstimateVersion,
        workshopOrder: {
          findFirst: vi.fn().mockResolvedValue({
            status: WorkshopOrderStatus.SCHEDULED,
            site_id: 's-1',
            purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
            staging_location_id: null,
          }),
        },
        $transaction: vi.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
      },
      domainEventStore: { appendInTx: vi.fn() },
      partsRequisitionService: {},
    } as unknown as WorkshopIntakeServices;

    await executeCancelWorkshopOrder(services, 'wo-1');

    expect(updateMany.mock.calls[0][0].data).toMatchObject({
      status: WorkshopOrderStatus.CANCELLED,
      reschedule_notice_from_start_at: null,
    });
  });
});
