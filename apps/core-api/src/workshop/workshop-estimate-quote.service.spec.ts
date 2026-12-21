import { ConflictException, ForbiddenException } from '@nestjs/common';
import { WorkshopOrderStatus } from '@prisma/client';
import { WorkshopEstimateQuoteService } from './workshop-estimate-quote.service.js';

const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const VEHICLE = '22222222-2222-4222-8222-222222222222';

function build(role: string | null = 'ADMIN') {
  const prisma = {
    workshopOrder: { findFirst: jest.fn(), findFirstOrThrow: jest.fn() },
    vehicle: { findFirst: jest.fn().mockResolvedValue({ customer_id: CUSTOMER }) },
  };
  const tenantContext = {
    getAuthenticatedUser: jest.fn().mockReturnValue({ role }),
    getTenantId: jest.fn().mockResolvedValue('t1'),
  };
  const siteContext = { getSiteId: jest.fn().mockResolvedValue('s1') };
  const intake = {
    createForEstimate: jest
      .fn()
      .mockResolvedValue({ id: 'o1', order_number: 'WO-1' }),
  };
  const estimates = {
    createForOrder: jest.fn().mockResolvedValue({
      id: 'e1',
      estimate_number: 'KV-2026-0001',
      versions: [{ id: 'v1', version: 1 }],
    }),
  };
  const service = new WorkshopEstimateQuoteService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    intake as never,
    estimates as never,
  );
  return { service, prisma, intake, estimates };
}

describe('WorkshopEstimateQuoteService', () => {
  const dto = { customerId: CUSTOMER, vehicleId: VEHICLE };

  it('creates an intake-less order and its estimate (happy path)', async () => {
    const { service, prisma, intake, estimates } = build();
    prisma.workshopOrder.findFirst.mockResolvedValue(null);

    await expect(service.create(dto)).resolves.toEqual({
      orderId: 'o1',
      orderNumber: 'WO-1',
      estimateId: 'e1',
      estimateNumber: 'KV-2026-0001',
      versionId: 'v1',
      version: 1,
      reused: false,
      warnings: [],
    });
    expect(intake.createForEstimate).toHaveBeenCalledWith(
      expect.not.objectContaining({ odometer: expect.anything() }),
    );
    expect(prisma.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 't1', site_id: 's1' }),
      }),
    );
    expect(estimates.createForOrder).toHaveBeenCalledWith('o1', dto, undefined);
  });

  it('AUT-2539: passes "vom Kunden angefragt" on to the estimate create', async () => {
    const { service, prisma, estimates } = build();
    prisma.workshopOrder.findFirst.mockResolvedValue(null);
    const unrequested = { ...dto, requested_by_customer: false };

    await service.create(unrequested);

    expect(estimates.createForOrder).toHaveBeenCalledWith(
      'o1',
      unrequested,
      false,
    );
  });

  it('AUT-2531: creates with a customer that is not the holder and warns (no block)', async () => {
    const { service, prisma, intake } = build();
    prisma.workshopOrder.findFirst.mockResolvedValue(null);
    prisma.vehicle.findFirst.mockResolvedValue({
      customer_id: '33333333-3333-4333-8333-333333333333',
    });

    await expect(service.create(dto)).resolves.toMatchObject({
      orderId: 'o1',
      warnings: ['CUSTOMER_NOT_VEHICLE_HOLDER'],
    });
    expect(intake.createForEstimate).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: CUSTOMER, vehicleId: VEHICLE }),
    );
  });

  it('AUT-2531: no warning for a vehicle without holder', async () => {
    const { service, prisma } = build();
    prisma.workshopOrder.findFirst.mockResolvedValue(null);
    prisma.vehicle.findFirst.mockResolvedValue({ customer_id: null });

    await expect(service.create(dto)).resolves.toMatchObject({ warnings: [] });
  });

  it('reuses the open order and creates the missing estimate', async () => {
    const { service, prisma, intake, estimates } = build();
    prisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'o9',
      order_number: 'WO-9',
    });
    prisma.workshopOrder.findFirstOrThrow.mockResolvedValue({
      status: WorkshopOrderStatus.IN_PROGRESS,
      customer_id: CUSTOMER,
      estimates: [],
    });

    await expect(service.create(dto)).resolves.toMatchObject({
      orderId: 'o9',
      estimateId: 'e1',
      versionId: 'v1',
      reused: true,
    });
    expect(intake.createForEstimate).not.toHaveBeenCalled();
    expect(estimates.createForOrder).toHaveBeenCalledWith('o9', dto, undefined);
  });

  it('returns the existing estimate of a reused order without creating another', async () => {
    const { service, prisma, estimates } = build();
    prisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'o9',
      order_number: 'WO-9',
    });
    prisma.workshopOrder.findFirstOrThrow.mockResolvedValue({
      status: WorkshopOrderStatus.INTAKE,
      customer_id: CUSTOMER,
      estimates: [
        {
          id: 'e7',
          estimate_number: 'KV-2026-0007',
          versions: [{ id: 'v3', version: 3 }],
        },
      ],
    });

    await expect(service.create(dto)).resolves.toMatchObject({
      estimateId: 'e7',
      estimateNumber: 'KV-2026-0007',
      versionId: 'v3',
      version: 3,
      reused: true,
      warnings: [],
    });
    expect(estimates.createForOrder).not.toHaveBeenCalled();
  });

  it.each([
    [WorkshopOrderStatus.SCHEDULED, CUSTOMER],
    [WorkshopOrderStatus.INTAKE, '33333333-3333-4333-8333-333333333333'],
  ])(
    'conflicts for a live order that cannot be reused (%s)',
    async (status, customerId) => {
      const { service, prisma } = build();
      prisma.workshopOrder.findFirst.mockResolvedValue({
        id: 'o9',
        order_number: 'WO-9',
      });
      prisma.workshopOrder.findFirstOrThrow.mockResolvedValue({
        status,
        customer_id: customerId,
        estimates: [],
      });

      await expect(service.create(dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    },
  );

  it.each(['TECH', 'MECHANIC', null])(
    'refuses role %s before any write (403)',
    async (role) => {
      const { service, prisma, intake } = build(role);

      await expect(service.create(dto)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.workshopOrder.findFirst).not.toHaveBeenCalled();
      expect(intake.createForEstimate).not.toHaveBeenCalled();
    },
  );
});
