import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  WorkshopOrderPriority,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  assertActiveSiteMatch,
  assertExpectedSiteMatch,
  executeUpdateOrder,
  hasScheduleUpdateFields,
  isOrderRetargeting,
  isUnscheduledMechanicChange,
} from './workshop-intake-update.helpers.js';

const persistedOrder = {
  id: 'wo-1',
  site_id: 'site-1',
  status: WorkshopOrderStatus.SCHEDULED,
  purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
  vehicle_id: 'v-1',
  bay_id: 'bay-1',
  mechanic_id: null,
  staging_location_id: null,
  reported_issue: 'Brakes',
  notes: null,
  scheduled_start_at: null,
  scheduled_end_at: null,
};

function buildServices(existing: unknown, activeSiteId = 'site-1') {
  const updatedOrder = { id: 'wo-1', site_id: 'site-1' };
  const tx = {
    workshopRepairOrder: { deleteMany: vi.fn() },
    site: { findFirst: vi.fn().mockResolvedValue(null) },
    workshopHoliday: { findMany: vi.fn().mockResolvedValue([]) },
    workshopOrder: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: vi.fn().mockResolvedValue(updatedOrder),
    },
  };
  const prisma = {
    workshopOrder: {
      findFirst: vi.fn().mockResolvedValue(existing),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: vi.fn().mockResolvedValue(updatedOrder),
    },
    $transaction: vi.fn((callback: (client: unknown) => unknown) =>
      callback(tx),
    ),
  };
  const services = {
    prisma,
    tenantContext: { getTenantId: vi.fn().mockResolvedValue('tenant-1') },
    siteContext: {
      getSiteId: vi.fn().mockResolvedValue(activeSiteId),
      listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1', 'site-2']),
    },
    scheduleService: {
      rescheduleOrder: vi.fn().mockResolvedValue({
        bayId: 'bay-2',
        mechanicId: null,
        start: new Date('2026-10-20T08:00:00Z'),
        end: new Date('2026-10-20T10:00:00Z'),
      }),
    },
    partsRequisitionService: { releaseReservation: vi.fn() },
    domainEventStore: { appendInTx: vi.fn().mockResolvedValue(null) },
  } as any;
  return { services, prisma, tx, updatedOrder };
}

describe('isOrderRetargeting', () => {
  it('is false when the dto names no site', () => {
    expect(isOrderRetargeting({}, 'site-1')).toBe(false);
  });

  it('is false when the dto names the persisted site', () => {
    expect(isOrderRetargeting({ siteId: 'site-1' }, 'site-1')).toBe(false);
  });

  it('is true when the dto names a different site', () => {
    expect(isOrderRetargeting({ siteId: 'site-2' }, 'site-1')).toBe(true);
  });
});

describe('assertActiveSiteMatch', () => {
  it('reports a plain update made from another site as not found', () => {
    expect(() =>
      assertActiveSiteMatch(false, 'site-1', 'site-2', 'wo-1'),
    ).toThrow(NotFoundException);
  });

  it('allows the persisted site to act on its own order', () => {
    expect(() =>
      assertActiveSiteMatch(false, 'site-1', 'site-1', 'wo-1'),
    ).not.toThrow();
  });

  it('allows a retarget away from the active site', () => {
    expect(() =>
      assertActiveSiteMatch(true, 'site-1', 'site-2', 'wo-1'),
    ).not.toThrow();
  });
});

describe('assertExpectedSiteMatch', () => {
  it('accepts an update without an expected site', () => {
    expect(() => assertExpectedSiteMatch(undefined, 'site-1')).not.toThrow();
  });

  it('accepts an expected site that matches the persisted site', () => {
    expect(() => assertExpectedSiteMatch('site-1', 'site-1')).not.toThrow();
  });

  it('rejects a stale expected site with a conflict', () => {
    expect(() => assertExpectedSiteMatch('site-0', 'site-1')).toThrow(
      ConflictException,
    );
  });
});

describe('hasScheduleUpdateFields', () => {
  it.each(['bayId', 'scheduledStartAt', 'scheduledEndAt', 'mechanicId'])(
    'treats %s as a schedule change',
    (field) => {
      expect(hasScheduleUpdateFields({ [field]: 'x' })).toBe(true);
    },
  );

  it('ignores note, issue and priority edits', () => {
    expect(
      hasScheduleUpdateFields({
        notes: 'x',
        reportedIssue: 'y',
        priority: WorkshopOrderPriority.HIGH,
      }),
    ).toBe(false);
  });
});

describe('isUnscheduledMechanicChange (AUT-2507)', () => {
  const intake = {
    status: WorkshopOrderStatus.INTAKE,
    scheduled_start_at: null,
    scheduled_end_at: null,
  };

  it('is true for a mechanic-only change on an INTAKE order without a window', () => {
    expect(isUnscheduledMechanicChange(intake, { mechanicId: 'm-1' })).toBe(
      true,
    );
    expect(isUnscheduledMechanicChange(intake, { mechanicId: null })).toBe(
      true,
    );
  });

  it('is false when a bay or a window field is part of the change', () => {
    expect(
      isUnscheduledMechanicChange(intake, { mechanicId: 'm-1', bayId: 'b-1' }),
    ).toBe(false);
    expect(
      isUnscheduledMechanicChange(intake, {
        mechanicId: 'm-1',
        scheduledStartAt: '2026-12-20T08:00:00Z',
      }),
    ).toBe(false);
  });

  it('is false for a scheduled order, which keeps the conflict check', () => {
    expect(
      isUnscheduledMechanicChange(
        {
          status: WorkshopOrderStatus.SCHEDULED,
          scheduled_start_at: new Date('2026-12-20T08:00:00Z'),
          scheduled_end_at: new Date('2026-12-20T10:00:00Z'),
        },
        { mechanicId: 'm-1' },
      ),
    ).toBe(false);
  });

  it('is false without a mechanic change', () => {
    expect(isUnscheduledMechanicChange(intake, { notes: 'x' })).toBe(false);
  });
});

describe('executeUpdateOrder', () => {
  it('reports a missing or unauthorised order as not found', async () => {
    const { services, prisma } = buildServices(null);

    await expect(
      executeUpdateOrder(services, 'wo-1', { notes: 'x' }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'wo-1',
          tenant_id: 'tenant-1',
          site_id: { in: ['site-1', 'site-2'] },
        },
      }),
    );
  });

  it('rejects edits to an invoiced order', async () => {
    const { services } = buildServices({
      ...persistedOrder,
      status: WorkshopOrderStatus.INVOICED,
    });

    await expect(
      executeUpdateOrder(services, 'wo-1', { notes: 'x' }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSHOP_ORDER_ALREADY_INVOICED' },
    });
  });

  it('applies a notes-only change through the basic update path', async () => {
    const { services, prisma, updatedOrder } = buildServices(persistedOrder);

    await expect(
      executeUpdateOrder(services, 'wo-1', { notes: 'Check tyres' }),
    ).resolves.toBe(updatedOrder);
    expect(prisma.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      data: { reported_issue: undefined, notes: 'Check tyres' },
    });
    expect(services.scheduleService.rescheduleOrder).not.toHaveBeenCalled();
  });

  describe('service adviser (AUT-4906)', () => {
    const withAdvisor = { ...persistedOrder, service_advisor_id: 'emp-1' };
    const build = (active: number) => {
      const built = buildServices(withAdvisor);
      const count = vi.fn().mockResolvedValue(active);
      built.services.prisma.employee = { count };
      return { ...built, count };
    };

    it('stores another active employee, and only on an open order', async () => {
      const { services, prisma, count } = build(1);

      await executeUpdateOrder(services, 'wo-1', {
        serviceAdvisorId: 'emp-2',
        expectedServiceAdvisorId: 'emp-1',
      });

      expect(count).toHaveBeenCalledWith({
        where: { id: 'emp-2', tenant_id: 'tenant-1', is_active: true },
      });
      const write = prisma.workshopOrder.updateMany.mock.calls[0][0];
      expect(write.data.service_advisor_id).toBe('emp-2');
      expect(write.where.AND).toEqual([
        { service_advisor_id: 'emp-1' },
        { status: { notIn: ['INVOICED', 'CANCELLED'] } },
      ]);
    });

    it('clears the adviser without a lookup', async () => {
      const { services, prisma, count } = build(0);

      await executeUpdateOrder(services, 'wo-1', { serviceAdvisorId: null });

      expect(count).not.toHaveBeenCalled();
      expect(
        prisma.workshopOrder.updateMany.mock.calls[0][0].data
          .service_advisor_id,
      ).toBeNull();
    });

    it('refuses somebody who is no active employee and writes nothing', async () => {
      const { services, prisma } = build(0);

      await expect(
        executeUpdateOrder(services, 'wo-1', { serviceAdvisorId: 'emp-2' }),
      ).rejects.toMatchObject({
        status: 422,
        response: { code: 'WORKSHOP_ORDER_SERVICE_ADVISOR_INVALID' },
      });
      expect(prisma.workshopOrder.updateMany).not.toHaveBeenCalled();
    });

    it('saves an order whose adviser left the company when the person stays the same', async () => {
      const { services, prisma, count } = build(0);

      await executeUpdateOrder(services, 'wo-1', {
        notes: 'x',
        serviceAdvisorId: 'emp-1',
        expectedServiceAdvisorId: null,
      });

      expect(count).not.toHaveBeenCalled();
      expect(prisma.workshopOrder.updateMany).toHaveBeenCalledWith({
        where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
        data: { reported_issue: undefined, notes: 'x' },
      });
    });
  });

  it('sets and clears the order priority without touching the schedule (AUT-1938)', async () => {
    const { services, prisma } = buildServices(persistedOrder);

    await executeUpdateOrder(services, 'wo-1', {
      priority: WorkshopOrderPriority.HIGH,
    });
    expect(prisma.workshopOrder.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      data: expect.objectContaining({ priority: WorkshopOrderPriority.HIGH }),
    });

    await executeUpdateOrder(services, 'wo-1', { priority: null });
    expect(prisma.workshopOrder.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      data: expect.objectContaining({ priority: null }),
    });
    expect(services.scheduleService.rescheduleOrder).not.toHaveBeenCalled();
  });

  it('sets and clears the promised pickup time without touching the schedule (AUT-1962)', async () => {
    const { services, prisma } = buildServices(persistedOrder);

    await executeUpdateOrder(services, 'wo-1', {
      pickupPromisedAt: '2026-12-10T16:00:00.000Z',
    });
    expect(prisma.workshopOrder.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      data: expect.objectContaining({
        pickup_promised_at: new Date('2026-12-10T16:00:00.000Z'),
      }),
    });

    await executeUpdateOrder(services, 'wo-1', { pickupPromisedAt: null });
    expect(prisma.workshopOrder.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      data: expect.objectContaining({ pickup_promised_at: null }),
    });
    expect(services.scheduleService.rescheduleOrder).not.toHaveBeenCalled();
  });

  it('routes a bay change through the reschedule path inside a transaction', async () => {
    const { services, prisma, tx, updatedOrder } =
      buildServices(persistedOrder);
    const dto = { bayId: 'bay-2' };

    await expect(executeUpdateOrder(services, 'wo-1', dto)).resolves.toBe(
      updatedOrder,
    );
    expect(services.scheduleService.rescheduleOrder).toHaveBeenCalledWith(
      'wo-1',
      expect.objectContaining({
        vehicle_id: 'v-1',
        bay_id: 'bay-1',
        status: WorkshopOrderStatus.SCHEDULED,
      }),
      dto,
      tx,
    );
    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      data: expect.objectContaining({ bay_id: 'bay-2' }),
    });
    expect(prisma.workshopOrder.updateMany).not.toHaveBeenCalled();
    expect(services.domainEventStore.appendInTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        eventType: 'workshop_order.rescheduled.v1',
        entityId: 'wo-1',
        payload: {
          previous: { bay_id: 'bay-1', start_at: null, end_at: null },
          current: {
            bay_id: 'bay-2',
            start_at: '2026-10-20T08:00:00.000Z',
            end_at: '2026-10-20T10:00:00.000Z',
          },
        },
      }),
    );
  });

  it('emits no reschedule event when only the mechanic changes', async () => {
    const { services } = buildServices({
      ...persistedOrder,
      scheduled_start_at: new Date('2026-10-20T08:00:00Z'),
      scheduled_end_at: new Date('2026-10-20T10:00:00Z'),
    });
    services.scheduleService.rescheduleOrder.mockResolvedValue({
      bayId: 'bay-1',
      mechanicId: 'm-1',
      start: new Date('2026-10-20T08:00:00Z'),
      end: new Date('2026-10-20T10:00:00Z'),
    });

    await executeUpdateOrder(services, 'wo-1', { mechanicId: 'm-1' });

    expect(services.domainEventStore.appendInTx).not.toHaveBeenCalled();
  });

  it('rejects a stale expected site before writing anything', async () => {
    const { services, prisma } = buildServices(persistedOrder);

    await expect(
      executeUpdateOrder(services, 'wo-1', {
        notes: 'x',
        expectedSiteId: 'site-0',
      }),
    ).rejects.toThrow(ConflictException);
    expect(prisma.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a plain edit when the active site does not own the order', async () => {
    const { services, prisma } = buildServices(persistedOrder, 'site-2');

    await expect(
      executeUpdateOrder(services, 'wo-1', { notes: 'x' }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.workshopOrder.updateMany).not.toHaveBeenCalled();
  });
  describe('bill-to customer (AUT-638)', () => {
    const BILL_TO_ID = '11111111-1111-4111-8111-111111111111';

    it('changes the bill-to of a not yet invoiced order within the tenant', async () => {
      const { services, prisma, tx, updatedOrder } =
        buildServices(persistedOrder);
      const findCustomer = vi.fn().mockResolvedValue({ id: BILL_TO_ID });
      Object.assign(prisma, { customer: { findFirst: findCustomer } });

      await expect(
        executeUpdateOrder(services, 'wo-1', { billToCustomerId: BILL_TO_ID }),
      ).resolves.toBe(updatedOrder);

      expect(findCustomer).toHaveBeenCalledWith({
        where: { id: BILL_TO_ID, tenant_id: 'tenant-1' },
        select: { id: true, default_bill_to_customer_id: true },
      });
      expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith({
        where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
        data: expect.objectContaining({ bill_to_customer_id: BILL_TO_ID }),
      });
    });

    it('clears the bill-to with null', async () => {
      const { services, tx } = buildServices(persistedOrder);

      await executeUpdateOrder(services, 'wo-1', { billToCustomerId: null });

      expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith({
        where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
        data: expect.objectContaining({ bill_to_customer_id: null }),
      });
    });

    it('rejects a bill-to change once the order is invoiced', async () => {
      const { services, prisma } = buildServices({
        ...persistedOrder,
        status: WorkshopOrderStatus.INVOICED,
      });

      await expect(
        executeUpdateOrder(services, 'wo-1', { billToCustomerId: BILL_TO_ID }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'WORKSHOP_ORDER_ALREADY_INVOICED' },
      });
      expect(prisma.workshopOrder.updateMany).not.toHaveBeenCalled();
    });

    it('never sets a bill-to customer from another tenant', async () => {
      const { services, prisma } = buildServices(persistedOrder);
      Object.assign(prisma, {
        customer: { findFirst: vi.fn().mockResolvedValue(null) },
      });

      await expect(
        executeUpdateOrder(services, 'wo-1', { billToCustomerId: BILL_TO_ID }),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_BILL_TO_NOT_FOUND' },
      });
      expect(prisma.workshopOrder.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ['alone', {}],
      [
        'with a new window',
        { scheduledStartAt: '2026-10-20T08:00:00Z', bayId: 'bay-2' },
      ],
    ])(
      'drops the printed repair orders when the payer changes %s (AUT-4909)',
      async (_name, extra) => {
        const { services, tx } = buildServices(persistedOrder);

        await executeUpdateOrder(services, 'wo-1', {
          billToCustomerId: null,
          ...extra,
        });

        expect(tx.workshopRepairOrder.deleteMany).toHaveBeenCalledWith({
          where: {
            tenant_id: 'tenant-1',
            workshop_order_id: 'wo-1',
            status: 'PRINTED',
          },
        });
      },
    );

    it('does not touch the bill-to when the update omits it', async () => {
      const { services, prisma, tx } = buildServices(persistedOrder);

      await executeUpdateOrder(services, 'wo-1', { notes: 'x' });

      expect(tx.workshopRepairOrder.deleteMany).not.toHaveBeenCalled();

      expect(prisma.workshopOrder.updateMany).toHaveBeenCalledWith({
        where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
        data: { reported_issue: undefined, notes: 'x' },
      });
    });
  });
});
