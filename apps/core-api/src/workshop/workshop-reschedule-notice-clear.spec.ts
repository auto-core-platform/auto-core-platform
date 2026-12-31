import { WorkshopOrderPurpose, WorkshopOrderStatus } from '@prisma/client';
import { executeCancelWorkshopOrder } from './workshop-order-cancel.helpers.js';
import { tryPromoteScheduledOrder } from './workshop-intake-insert.helpers.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';
import type { CreateWorkshopOrderDto } from './dto/create-workshop-order.dto.js';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';

describe('open reschedule notice is cleared when the order leaves SCHEDULED (AUT-2649)', () => {
  it('clears the marker when a scheduled order is taken over', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      vehicle: { findFirst: jest.fn().mockResolvedValue({ mileage: 100 }) },
      workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: {
        updateMany,
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'wo-1',
            scheduled_start_at: new Date('2026-12-14T08:00:00Z'),
          },
        ]),
        findFirst: jest.fn().mockResolvedValue({ id: 'wo-1' }),
      },
    };

    await tryPromoteScheduledOrder(
      tx as never,
      't-1',
      's-1',
      { vehicleId: 'v-1', scheduledOrderId: 'wo-1', reportedIssue: 'x' },
      { appendInTx: jest.fn() },
    );

    expect(updateMany.mock.calls[0][0].data).toMatchObject({
      status: WorkshopOrderStatus.INTAKE,
      reschedule_notice_from_start_at: null,
    });
  });

  it('clears the marker when a scheduled order is cancelled', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      workshopOrder: {
        updateMany,
        findFirstOrThrow: jest.fn().mockResolvedValue({ id: 'wo-1' }),
      },
      workshopTask: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      laborEntry: { findFirst: jest.fn().mockResolvedValue(null) },
      invoice: { findFirst: jest.fn().mockResolvedValue(null) },
      partsReservation: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      loanerBooking: { findFirst: jest.fn().mockResolvedValue(null) },
      vehicleNotice: { findMany: jest.fn().mockResolvedValue([]) },
      workshopEstimateVersion: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const services = {
      tenantContext: {
        getTenantId: jest.fn().mockResolvedValue('t-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      },
      siteContext: {
        getSiteId: jest.fn().mockResolvedValue('s-1'),
        listAuthorizedSiteIds: jest.fn().mockResolvedValue(['s-1']),
      },
      prisma: {
        workshopEstimateVersion: tx.workshopEstimateVersion,
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue({
            status: WorkshopOrderStatus.SCHEDULED,
            site_id: 's-1',
            purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
            staging_location_id: null,
          }),
        },
        $transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
      },
      domainEventStore: { appendInTx: jest.fn() },
      partsRequisitionService: {},
    } as unknown as WorkshopIntakeServices;

    await executeCancelWorkshopOrder(services, 'wo-1');

    expect(updateMany.mock.calls[0][0].data).toMatchObject({
      status: WorkshopOrderStatus.CANCELLED,
      reschedule_notice_from_start_at: null,
    });
  });
});
