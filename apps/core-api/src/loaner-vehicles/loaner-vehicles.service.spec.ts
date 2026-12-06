import { BadRequestException, ConflictException } from '@nestjs/common';
import { LoanerBookingStatus, Prisma } from '@prisma/client';
import {
  LOANER_BOOKING_OVERLAP,
  LOANER_VEHICLE_OVERDUE,
} from './loaner.constants.js';
import { getLoanerNow, setLoanerNowForTests } from './loaner-clock.js';
import { LoanerVehiclesService } from './loaner-vehicles.service.js';

describe('LoanerVehiclesService', () => {
  let service: LoanerVehiclesService;

  beforeEach(() => {
    service = new LoanerVehiclesService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    setLoanerNowForTests(undefined);
  });

  afterEach(() => {
    setLoanerNowForTests(undefined);
  });

  it('rejects invalid planned ranges', () => {
    const from = new Date('2026-10-10T10:00:00.000Z');
    const to = new Date('2026-10-10T09:00:00.000Z');
    expect(() => service.assertPlannedRange(from, to)).toThrow(
      BadRequestException,
    );
  });

  it('detects postgres overlap errors', () => {
    expect(
      service.isLoanerOverlapError(
        new Error(
          'duplicate key violates exclusion constraint loaner_bookings_no_active_overlap',
        ),
      ),
    ).toBe(true);
    expect(service.isLoanerOverlapError(new Error('23P01: exclusion'))).toBe(
      true,
    );
  });

  it('maps overlap errors to conflict response code', () => {
    try {
      service.rethrowOverlapIfNeeded(
        new Error('loaner_bookings_no_active_overlap'),
      );
      fail('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      const response = (error as ConflictException).getResponse() as {
        code?: string;
      };
      expect(response.code).toBe(LOANER_BOOKING_OVERLAP);
    }
  });

  it('maps booking transaction conflicts to the overlap response', () => {
    const error = new Prisma.PrismaClientKnownRequestError(
      'Transaction failed due to a write conflict or a deadlock.',
      {
        code: 'P2034',
        clientVersion: '7.10.0',
        meta: { modelName: 'LoanerBooking' },
      },
    );

    expect(() => service.rethrowLoanerBookingCreateError(error)).toThrow(
      ConflictException,
    );
  });

  it('lists overdue bookings against injected clock', async () => {
    const fixedNow = new Date('2026-10-05T12:00:00.000Z');
    setLoanerNowForTests(fixedNow);

    const prisma = {
      loanerBooking: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'booking-1',
            loaner_vehicle_id: 'lv-1',
            workshop_order_id: null,
            customer_id: 'cust-1',
            planned_from: new Date('2026-10-01T08:00:00.000Z'),
            planned_to: new Date('2026-10-04T08:00:00.000Z'),
            status: LoanerBookingStatus.HANDED_OVER,
            handed_over_at: new Date('2026-10-01T08:30:00.000Z'),
            returned_at: null,
            odometer_out: null,
            odometer_in: null,
            fuel_out: null,
            fuel_in: null,
            damage_notes_out: null,
            damage_notes_in: null,
            driver_licence_checked: false,
            licence_checked_by_id: null,
            notes: null,
            createdAt: fixedNow,
            updatedAt: fixedNow,
            customer: {
              id: 'cust-1',
              first_name: 'Pilot',
              last_name: 'Customer',
              company_name: null,
            },
            loaner_vehicle: {
              id: 'lv-1',
              display_name: 'Pool 1',
              site_id: 'site-1',
            },
          },
        ]),
      },
    };

    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    };
    const siteContext = {
      getSiteId: jest.fn().mockResolvedValue('site-1'),
    };
    const authorization = {
      assertReadAccess: jest.fn(),
    };

    const overdueService = new LoanerVehiclesService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
      authorization as never,
    );

    const result = await overdueService.listOverdue();
    expect(result.asOf).toBe(fixedNow.toISOString());
    expect(result.data).toHaveLength(1);
    expect(prisma.loanerBooking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          planned_to: { lt: fixedNow },
          status: LoanerBookingStatus.HANDED_OVER,
        }),
      }),
    );
    expect(getLoanerNow().toISOString()).toBe(fixedNow.toISOString());
  });

  it('lists not-picked-up reservations by planned pickup, not by planned return', async () => {
    const fixedNow = new Date('2026-10-05T12:00:00.000Z');
    setLoanerNowForTests(fixedNow);
    const prisma = {
      loanerBooking: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const notPickedUpService = new LoanerVehiclesService(
      prisma as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { assertReadAccess: jest.fn() } as never,
    );

    const result = await notPickedUpService.listNotPickedUp();

    expect(result.asOf).toBe(fixedNow.toISOString());
    expect(prisma.loanerBooking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          loaner_vehicle: { site_id: 'site-1' },
          status: LoanerBookingStatus.RESERVED,
          planned_from: { lt: fixedNow },
        }),
      }),
    );
  });

  it('tells overdue returns and not-picked-up reservations apart in the triage candidates', async () => {
    const asOf = new Date('2026-10-05T12:00:00.000Z');
    const created = new Date('2026-09-30T08:00:00.000Z');
    const prisma = {
      loanerBooking: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'handed',
            status: LoanerBookingStatus.HANDED_OVER,
            createdAt: created,
            planned_from: new Date('2026-10-01T08:00:00.000Z'),
            planned_to: new Date('2026-10-04T08:00:00.000Z'),
            loaner_vehicle: { site_id: 'site-1' },
          },
          {
            id: 'reserved',
            status: LoanerBookingStatus.RESERVED,
            createdAt: created,
            planned_from: new Date('2026-10-02T08:00:00.000Z'),
            planned_to: new Date('2026-10-06T08:00:00.000Z'),
            loaner_vehicle: { site_id: 'site-1' },
          },
        ]),
      },
    };
    const triageService = new LoanerVehiclesService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const rows = await triageService.listOverdueTriageCandidates(
      'tenant-1',
      ['site-1'],
      asOf,
    );

    expect(rows.map((row) => [row.entity_id, row.reason, row.due_at])).toEqual([
      ['handed', 'LOANER_RETURN_OVERDUE', new Date('2026-10-04T08:00:00.000Z')],
      ['reserved', 'LOANER_NOT_PICKED_UP', new Date('2026-10-02T08:00:00.000Z')],
    ]);
    expect(prisma.loanerBooking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          loaner_vehicle: { site_id: { in: ['site-1'] } },
          OR: [
            {
              status: LoanerBookingStatus.HANDED_OVER,
              planned_to: { lt: asOf },
            },
            {
              status: LoanerBookingStatus.RESERVED,
              planned_from: { lt: asOf },
            },
          ],
        }),
      }),
    );
  });

  it('marks vehicles unavailable when an active booking overlaps the window', async () => {
    const from = new Date('2026-10-10T08:00:00.000Z');
    const to = new Date('2026-10-12T08:00:00.000Z');
    const asOf = new Date('2026-10-11T08:00:00.000Z');
    setLoanerNowForTests(asOf);

    const prisma = {
      loanerVehicle: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'lv-1',
            tenant_id: 'tenant-1',
            site_id: 'site-1',
            vehicle_id: 'veh-1',
            display_name: 'Pool 1',
            status: 'AVAILABLE',
            daily_rate_cents: null,
            insurance_note: null,
            active: true,
            createdAt: asOf,
            updatedAt: asOf,
            vehicle: {
              id: 'veh-1',
              make: 'VW',
              model: 'Golf',
              year: 2022,
              plate: 'W-LOAN1',
              vin: 'VINLOAN1',
            },
          },
        ]),
      },
      loanerBooking: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              loaner_vehicle_id: 'lv-1',
            },
          ]),
      },
    };

    const availabilityService = new LoanerVehiclesService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      } as never,
      {
        getSiteId: jest.fn().mockResolvedValue('site-1'),
      } as never,
      { assertReadAccess: jest.fn() } as never,
    );

    const result = await availabilityService.getAvailability({
      from: from.toISOString(),
      to: to.toISOString(),
    });

    expect(result.data[0].available).toBe(false);
  });

  describe('overdue loan blocks new reservations (AUT-1994)', () => {
    const now = new Date('2026-12-06T10:00:00.000Z');
    const fleetVehicle = { id: 'lv-1', active: true, status: 'AVAILABLE' };

    function buildService(overdueRow: { id: string } | null, extra = {}) {
      const create = jest.fn().mockResolvedValue({ id: 'new-booking' });
      const findFirst = jest.fn().mockResolvedValue(overdueRow);
      const prisma = {
        loanerVehicle: { findFirst: jest.fn().mockResolvedValue(fleetVehicle) },
        customer: { findFirst: jest.fn().mockResolvedValue({ id: 'cust-1' }) },
        loanerBooking: { findFirst, create },
        ...extra,
      };
      const svc = new LoanerVehiclesService(
        prisma as never,
        {
          getTenantId: jest.fn().mockResolvedValue('tenant-1'),
          getAuthenticatedUser: jest.fn().mockReturnValue(null),
        } as never,
        { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
        { assertWriteAccess: jest.fn() } as never,
      );
      return { svc, prisma, create, findFirst };
    }

    const dto = {
      loanerVehicleId: 'lv-1',
      customerId: 'cust-1',
      plannedFrom: '2026-12-07T07:00:00.000Z',
      plannedTo: '2026-12-07T16:00:00.000Z',
    };

    beforeEach(() => setLoanerNowForTests(now));

    it('createBooking rejects with LOANER_VEHICLE_OVERDUE, scoped by tenant and site', async () => {
      const { svc, create, findFirst } = buildService({ id: 'handed-over' });
      const error = await svc.createBooking(dto).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect(
        ((error as ConflictException).getResponse() as { code?: string }).code,
      ).toBe(LOANER_VEHICLE_OVERDUE);
      expect(create).not.toHaveBeenCalled();
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            loaner_vehicle_id: 'lv-1',
            loaner_vehicle: { site_id: 'site-1' },
            status: LoanerBookingStatus.HANDED_OVER,
            planned_to: { lte: now },
          }),
        }),
      );
    });

    it('createBooking still books when no overdue loan exists', async () => {
      const { svc, create } = buildService(null);
      await svc.createBooking(dto);
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ loaner_vehicle_id: 'lv-1' }),
        }),
      );
    });

    it('createReservedBookingInTransaction rejects an overdue vehicle', async () => {
      const { svc } = buildService(null);
      const tx = {
        loanerVehicle: { findFirst: jest.fn().mockResolvedValue(fleetVehicle) },
        loanerBooking: {
          findFirst: jest.fn().mockResolvedValue({ id: 'handed-over' }),
          create: jest.fn(),
        },
      };
      const error = await svc
        .createReservedBookingInTransaction(tx as never, {
          tenantId: 'tenant-1',
          siteId: 'site-1',
          workshopOrderId: 'wo-1',
          ...dto,
        })
        .catch((e: unknown) => e);
      expect(
        ((error as ConflictException).getResponse() as { code?: string }).code,
      ).toBe(LOANER_VEHICLE_OVERDUE);
      expect(tx.loanerBooking.create).not.toHaveBeenCalled();
    });

    it('updateBooking rejects moving dates of a booking on an overdue vehicle', async () => {
      const existing = {
        id: 'b-1',
        loaner_vehicle_id: 'lv-1',
        planned_from: new Date('2026-12-08T07:00:00.000Z'),
        planned_to: new Date('2026-12-08T16:00:00.000Z'),
      };
      const { svc, prisma } = buildService({ id: 'handed-over' });
      (prisma.loanerBooking.findFirst as jest.Mock)
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce({ id: 'handed-over' });
      const error = await svc
        .updateBooking('b-1', { plannedFrom: '2026-12-07T07:00:00.000Z' })
        .catch((e: unknown) => e);
      expect(
        ((error as ConflictException).getResponse() as { code?: string }).code,
      ).toBe(LOANER_VEHICLE_OVERDUE);
    });
  });
});
