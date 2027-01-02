import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WorkshopBookingPackageService } from './workshop-booking-package.service.js';

describe('WorkshopBookingPackageService', () => {
  const mockPrisma = {
    site: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c-1' }) },
    vehicle: { findFirst: jest.fn().mockResolvedValue({ id: 'v-1' }) },
    workshopOrder: { findFirst: jest.fn().mockResolvedValue(null) },
    employee: { findFirst: jest.fn().mockResolvedValue({ id: 'emp-1' }) },
    $transaction: jest.fn(async (work: (tx: unknown) => Promise<unknown>) =>
      work({}),
    ),
  };
  const mockTenant = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: jest
      .fn()
      .mockReturnValue({ userId: 'u-1', email: 'eva@example.com' }),
  };
  const mockSite = { getSiteId: jest.fn().mockResolvedValue('site-1') };
  const mockSchedule = { assertCanBook: jest.fn() };
  const mockLoanerAuth = { assertWriteAccess: jest.fn() };
  const mockLoanerVehicles = { createReservedBookingInTransaction: jest.fn() };
  const mockDomainEventStore = { appendInTx: jest.fn() };
  const mockPositionPlan = {
    hasPlanContent: jest.fn().mockReturnValue(false),
    parseStoredPlan: jest.fn().mockReturnValue(null),
    resolvePlan: jest.fn().mockResolvedValue(null),
    assertStoredPlanMatches: jest.fn(),
    applyPlanInTransaction: jest.fn(),
    toPayloadPositionPlan: jest.fn(),
  };

  let service: WorkshopBookingPackageService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new WorkshopBookingPackageService(
      mockPrisma as never,
      mockTenant as never,
      mockSite as never,
      mockSchedule as never,
      mockLoanerAuth as never,
      mockLoanerVehicles as never,
      mockDomainEventStore,
      mockPositionPlan as never,
    );
  });

  it('rejects a partial loaner on WorkshopIntent payloads before any transaction', async () => {
    await expect(
      service.applyPackage({
        customer_id: '00000000-0000-4000-8000-000000000001',
        vehicle_id: '00000000-0000-4000-8000-000000000002',
        bay_id: '00000000-0000-4000-8000-000000000003',
        schedule: {
          start_at: '2026-10-12T09:00:00.000Z',
          end_at: '2026-10-12T10:00:00.000Z',
        },
        loaner: {
          loaner_vehicle_id: '00000000-0000-4000-8000-000000000004',
          planned_from: '2026-10-12T09:00:00.000Z',
        },
      }),
    ).rejects.toThrow(BadRequestException);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('requires loaner write access before booking a loaner', async () => {
    mockLoanerAuth.assertWriteAccess.mockImplementation(() => {
      throw new ForbiddenException('forbidden');
    });
    await expect(
      service.applyPackage({
        customer_id: '00000000-0000-4000-8000-000000000001',
        vehicle_id: '00000000-0000-4000-8000-000000000002',
        bay_id: '00000000-0000-4000-8000-000000000003',
        scheduled_start_at: '2026-10-12T09:00:00.000Z',
        scheduled_end_at: '2026-10-12T10:00:00.000Z',
        loaner_vehicle_id: '00000000-0000-4000-8000-000000000004',
        planned_from: '2026-10-12T09:00:00.000Z',
        planned_to: '2026-10-12T10:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mockLoanerAuth.assertWriteAccess).toHaveBeenCalled();
  });

  it('rejects apply when the reviewed plan still has unresolved questions', async () => {
    mockPositionPlan.hasPlanContent.mockReturnValue(true);
    mockPositionPlan.parseStoredPlan.mockReturnValue({
      version: 1,
      fingerprint: 'x',
      lines: [],
      questions: [
        {
          code: 'UNSUPPORTED_SERVICE',
          message: 'Preset missing',
          preset_key: 'x',
        },
      ],
    });
    await expect(
      service.applyPackage({
        customer_id: '00000000-0000-4000-8000-000000000001',
        vehicle_id: '00000000-0000-4000-8000-000000000002',
        bay_id: '00000000-0000-4000-8000-000000000003',
        scheduled_start_at: '2026-10-12T09:00:00.000Z',
        scheduled_end_at: '2026-10-12T10:00:00.000Z',
        position_plan: { version: 1, lines: [], questions: [] },
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not open a transaction when PLAN_STALE is raised before writes', async () => {
    mockPositionPlan.hasPlanContent.mockReturnValue(true);
    mockPositionPlan.parseStoredPlan.mockReturnValue({
      version: 1,
      fingerprint: 'a',
      lines: [
        {
          kind: 'PART',
          catalogItemId: '00000000-0000-4000-8000-000000000099',
          laborOperationId: null,
          description: 'Part',
          quantity: '1.000',
          unit: 'pcs',
          unitPriceCents: 1000,
          netCents: 1000,
          reservation: 'reserved',
        },
      ],
    });
    mockPositionPlan.resolvePlan.mockResolvedValue({
      version: 1,
      fingerprint: 'b',
      lines: [
        {
          kind: 'PART',
          catalogItemId: '00000000-0000-4000-8000-000000000099',
          laborOperationId: null,
          description: 'Part',
          quantity: '1.000',
          unit: 'pcs',
          unitPriceCents: 1200,
          netCents: 1200,
          reservation: 'reserved',
        },
      ],
    });
    mockPositionPlan.assertStoredPlanMatches.mockImplementation(() => {
      throw new ConflictException({ code: 'PLAN_STALE' });
    });
    await expect(
      service.applyPackage({
        customer_id: '00000000-0000-4000-8000-000000000001',
        vehicle_id: '00000000-0000-4000-8000-000000000002',
        bay_id: '00000000-0000-4000-8000-000000000003',
        scheduled_start_at: '2026-10-12T09:00:00.000Z',
        scheduled_end_at: '2026-10-12T10:00:00.000Z',
        position_plan: { version: 1, lines: [] },
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });
  describe('customer identity (AUT-2479)', () => {
    const input = {
      customer_id: '00000000-0000-4000-8000-000000000001',
      vehicle_id: '00000000-0000-4000-8000-000000000002',
      bay_id: '00000000-0000-4000-8000-000000000003',
      scheduled_start_at: '2026-10-12T09:00:00.000Z',
      scheduled_end_at: '2026-10-12T10:00:00.000Z',
    };

    beforeEach(() => {
      mockPositionPlan.hasPlanContent.mockReturnValue(false);
      mockPositionPlan.parseStoredPlan.mockReturnValue(null);
      mockPrisma.customer.findFirst.mockResolvedValue({
        id: 'c-1',
        type: 'PRIVATE',
        first_name: 'Pilot',
        last_name: 'Customer',
        address_street: null,
        address_zip: null,
        address_city: null,
      });
    });

    it('refuses a booking for a customer without address and opens no transaction', async () => {
      const error = await service.applyPackage(input).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(
        (error as UnprocessableEntityException).getResponse(),
      ).toMatchObject({
        code: 'CUSTOMER_IDENTITY_INCOMPLETE',
        missingFields: ['address_street', 'address_zip', 'address_city'],
      });
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('lets a public appointment through when the caller opts out', async () => {
      await service.applyPackage(input, undefined, false).catch(() => null);
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    ['approver', 'emp-1'],
    ['none', null],
  ] as const)(
    'AUT-4623, AUT-4906: WHEN the car has a leasing company THEN the booked order bills it, names the source and stores the service adviser of %s',
    async (advisor, serviceAdvisorId) => {
      mockPrisma.customer.findFirst.mockResolvedValue({
        id: 'c-1',
        type: 'PRIVATE',
        first_name: 'Pilot',
        last_name: 'Customer',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      });
      mockSchedule.assertCanBook.mockResolvedValue({
        bayId: 'bay-1',
        mechanicId: null,
        start: new Date(),
        end: new Date(),
      });
      const create = jest.fn().mockResolvedValue({ id: 'wo-1' });
      const tx = {
        $queryRaw: jest
          .fn()
          .mockResolvedValue([{ id: 'site-1', is_active: true }]),
        site: { findFirst: jest.fn().mockResolvedValue(null) },
        workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
        customer: { findFirst: jest.fn().mockResolvedValue(null) },
        vehicleParty: {
          findMany: jest.fn().mockResolvedValue([
            {
              customer_id: 'leasing-1',
              role: 'LEASING',
              valid_from: new Date(Date.now() - 86_400_000),
              valid_to: null,
            },
          ]),
        },
        financeSettings: {
          upsert: jest.fn(),
          findFirst: jest
            .fn()
            .mockResolvedValue({ workshop_order_prefix: 'WO-' }),
          updateMany: jest.fn(),
          update: jest.fn().mockResolvedValue({
            next_workshop_order_number: 2,
            workshop_order_prefix: 'WO-',
          }),
        },
        vehicle: { findFirst: jest.fn().mockResolvedValue({ mileage: null }) },
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]), create },
      };
      mockPrisma.$transaction.mockImplementationOnce(async (work) => work(tx));

      const result = await service.applyPackage(
        {
          customer_id: '00000000-0000-4000-8000-000000000001',
          vehicle_id: '00000000-0000-4000-8000-000000000002',
          bay_id: '00000000-0000-4000-8000-000000000003',
          scheduled_start_at: '2026-10-12T09:00:00.000Z',
          scheduled_end_at: '2026-10-12T10:00:00.000Z',
        },
        undefined,
        true,
        advisor,
      );

      expect(result.bill_to_source).toBe('VEHICLE');
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            bill_to_customer_id: 'leasing-1',
            service_advisor_id: serviceAdvisorId,
          }),
        }),
      );
    },
  );

  it('AUT-4624: WHEN that leasing company is blocked THEN no order is booked', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      type: 'PRIVATE',
      first_name: 'Pilot',
      last_name: 'Customer',
      address_street: 'Teststraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
    });
    mockSchedule.assertCanBook.mockResolvedValue({
      bayId: 'bay-1',
      mechanicId: null,
      start: new Date(),
      end: new Date(),
    });
    const create = jest.fn().mockResolvedValue({ id: 'wo-1' });
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'site-1', is_active: true }]),
      site: { findFirst: jest.fn().mockResolvedValue(null) },
      customer: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'leasing-1', block_level: 'ALL' }),
      },
      vehicleParty: {
        findMany: jest.fn().mockResolvedValue([
          {
            customer_id: 'leasing-1',
            role: 'LEASING',
            valid_from: new Date(Date.now() - 86_400_000),
            valid_to: null,
          },
        ]),
      },
      financeSettings: {
        upsert: jest.fn(),
        findFirst: jest
          .fn()
          .mockResolvedValue({ workshop_order_prefix: 'WO-' }),
        updateMany: jest.fn(),
        update: jest.fn().mockResolvedValue({
          next_workshop_order_number: 2,
          workshop_order_prefix: 'WO-',
        }),
      },
      vehicle: { findFirst: jest.fn().mockResolvedValue({ mileage: null }) },
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]), create },
    };
    mockPrisma.$transaction.mockImplementationOnce(async (work) => work(tx));

    const booking = service.applyPackage({
      customer_id: '00000000-0000-4000-8000-000000000001',
      vehicle_id: '00000000-0000-4000-8000-000000000002',
      bay_id: '00000000-0000-4000-8000-000000000003',
      scheduled_start_at: '2026-10-12T09:00:00.000Z',
      scheduled_end_at: '2026-10-12T10:00:00.000Z',
    });

    await expect(booking).rejects.toMatchObject({
      response: { code: 'CUSTOMER_PAYER_BLOCKED_ORDERS' },
    });
    expect(create).not.toHaveBeenCalled();
  });
});
