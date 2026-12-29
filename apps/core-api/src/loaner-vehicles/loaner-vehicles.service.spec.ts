import { BadRequestException, ConflictException } from '@nestjs/common';
import { LoanerBookingStatus, Prisma } from '@prisma/client';
import {
  LOANER_BOOKING_OVERLAP,
  LOANER_PERIOD_END_IN_PAST,
  LOANER_ORDER_CUSTOMER_MISMATCH,
  LOANER_ORDER_NOT_OPEN,
  LOANER_VEHICLE_ALREADY_IN_FLEET,
  LOANER_VEHICLE_OVERDUE,
} from './loaner.constants.js';
import { getLoanerNow, setLoanerNowForTests } from './loaner-clock.js';
import { loanerOverlapException } from './loaner.errors.js';
import { fleetListHolderFilter } from './loaner-fleet-holder.js';
import { LoanerVehiclesService } from './loaner-vehicles.service.js';

describe('LoanerVehiclesService.createFleetVehicle duplicate (AUT-2518)', () => {
  function buildService(create: jest.Mock, existing: unknown) {
    const prisma = {
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', customer: null }),
      },
      loanerVehicle: {
        findFirst: jest.fn().mockResolvedValue(existing),
        create,
      },
    };
    const tenant = { getTenantId: jest.fn().mockResolvedValue('t-1') };
    const site = { getSiteId: jest.fn().mockResolvedValue('s-1') };
    const authorization = { assertWriteAccess: jest.fn() };
    return new LoanerVehiclesService(
      prisma as never,
      tenant as never,
      site as never,
      authorization as never,
    );
  }

  const dto = { vehicleId: 'veh-1', displayName: 'Fabia' } as never;

  it('rejects an existing fleet vehicle before insert', async () => {
    const create = jest.fn();
    const service = buildService(create, { display_name: 'Haus Fabia' });
    await expect(service.createFleetVehicle(dto)).rejects.toMatchObject({
      response: {
        code: LOANER_VEHICLE_ALREADY_IN_FLEET,
        displayName: 'Haus Fabia',
      },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('maps a racing P2002 to the own code instead of the generic one', async () => {
    const p2002 = new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target: ['tenant_id', 'vehicle_id'] },
    });
    const service = buildService(jest.fn().mockRejectedValue(p2002), null);
    await expect(service.createFleetVehicle(dto)).rejects.toMatchObject({
      response: { code: LOANER_VEHICLE_ALREADY_IN_FLEET },
    });
  });
});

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

  it('names customer and period of the conflicting follow-up booking', () => {
    const error = loanerOverlapException(
      {
        from: new Date('2026-10-13T08:00:00.000Z'),
        to: new Date('2026-10-15T18:00:00.000Z'),
      },
      { first_name: 'Pilot', last_name: 'Customer', company_name: null },
    );
    expect(error.getResponse()).toMatchObject({
      code: LOANER_BOOKING_OVERLAP,
      bookedBy: 'Pilot Customer',
      conflict: {
        customerLabel: 'Pilot Customer',
        plannedFrom: '2026-10-13T08:00:00.000Z',
        plannedTo: '2026-10-15T18:00:00.000Z',
      },
    });
  });

  it('rejects invalid planned ranges', () => {
    const from = new Date('2026-10-10T10:00:00.000Z');
    const to = new Date('2026-10-10T09:00:00.000Z');
    expect(() => service.assertPlannedRange(from, to)).toThrow(
      BadRequestException,
    );
  });

  describe('planned end in the past (AUT-2006)', () => {
    const now = new Date('2026-12-06T10:00:00.000Z');
    beforeEach(() => setLoanerNowForTests(now));

    it('rejects an end before now with LOANER_PERIOD_END_IN_PAST', () => {
      let thrown: unknown;
      try {
        service.assertPlannedEndNotPast(new Date('2026-12-06T09:59:00.000Z'));
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(BadRequestException);
      expect(
        ((thrown as BadRequestException).getResponse() as { code?: string })
          .code,
      ).toBe(LOANER_PERIOD_END_IN_PAST);
    });

    it('accepts an end at or after now', () => {
      expect(() => service.assertPlannedEndNotPast(now)).not.toThrow();
      expect(() =>
        service.assertPlannedEndNotPast(new Date('2026-12-07T10:00:00.000Z')),
      ).not.toThrow();
    });

    it('createBooking rejects a past end before touching the database', async () => {
      const svc = new LoanerVehiclesService(
        {} as never,
        {
          getTenantId: jest.fn().mockResolvedValue('t1'),
          getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
        } as never,
        { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
        { assertWriteAccess: jest.fn() } as never,
      );
      await expect(
        svc.createBooking({
          loanerVehicleId: 'lv-1',
          customerId: 'c1',
          plannedFrom: '2026-12-01T08:00:00.000Z',
          plannedTo: '2026-12-02T08:00:00.000Z',
        }),
      ).rejects.toMatchObject({
        response: { code: LOANER_PERIOD_END_IN_PAST },
      });
    });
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

  it('names the conflicting booking period in the overlap response', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      planned_from: new Date('2026-12-07T07:30:00.000Z'),
      planned_to: new Date('2026-12-07T18:00:00.000Z'),
    });
    const error = new Error('loaner_bookings_no_active_overlap');
    const period = await service.resolveOverlapPeriod(
      error,
      { loanerBooking: { findFirst } } as never,
      {
        tenantId: 't1',
        vehicleId: 'lv-1',
        from: new Date('2026-12-07T06:00:00.000Z'),
        to: new Date('2026-12-07T09:00:00.000Z'),
        excludeBookingId: 'b-self',
      },
    );
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { not: 'b-self' } }),
      }),
    );
    try {
      service.rethrowLoanerBookingCreateError(error, period);
      fail('expected throw');
    } catch (thrown) {
      expect((thrown as ConflictException).getResponse()).toMatchObject({
        code: LOANER_BOOKING_OVERLAP,
        bookedFrom: '07.12.2026 08:30',
        bookedTo: '07.12.2026 19:00',
      });
    }
  });

  describe('overlap wiring', () => {
    beforeEach(() =>
      setLoanerNowForTests(new Date('2026-12-01T00:00:00.000Z')),
    );

    const overlapError = new Error('loaner_bookings_no_active_overlap');
    const other = {
      planned_from: new Date('2026-12-07T07:30:00.000Z'),
      planned_to: new Date('2026-12-07T18:00:00.000Z'),
    };

    // The overdue gate looks up HANDED_OVER bookings; only the overlap lookup finds `other`.
    const bookingLookup = jest.fn(
      async (args: { where: { status?: unknown } }) =>
        args.where.status === 'HANDED_OVER' ? null : other,
    );

    function build(prisma: unknown) {
      return new LoanerVehiclesService(
        prisma as never,
        {
          getTenantId: jest.fn().mockResolvedValue('t1'),
          getAuthenticatedUser: jest.fn().mockReturnValue(undefined),
        } as never,
        { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
        { assertWriteAccess: jest.fn() } as never,
      );
    }

    it('names the conflicting period when createBooking hits the constraint', async () => {
      const prisma = {
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
        loanerVehicle: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'lv-1',
            active: true,
            status: 'AVAILABLE',
          }),
        },
        customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c1' }) },
        loanerBooking: {
          create: jest.fn().mockRejectedValue(overlapError),
          findFirst: bookingLookup,
        },
      };
      await expect(
        build(prisma).createBooking({
          loanerVehicleId: 'lv-1',
          customerId: 'c1',
          plannedFrom: '2026-12-07T06:00:00.000Z',
          plannedTo: '2026-12-07T09:00:00.000Z',
        }),
      ).rejects.toMatchObject({
        response: {
          bookedFrom: '07.12.2026 08:30',
          bookedTo: '07.12.2026 19:00',
        },
      });
    });

    it('excludes the booking itself when updateBooking hits the constraint', async () => {
      const lookup = jest
        .fn()
        .mockResolvedValueOnce({
          id: 'b1',
          loaner_vehicle_id: 'lv-1',
          planned_from: new Date('2026-12-07T06:00:00.000Z'),
          planned_to: new Date('2026-12-07T09:00:00.000Z'),
        })
        .mockResolvedValue(other);
      const prisma = {
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
        loanerBooking: { findFirst: lookup },
        $transaction: jest.fn().mockRejectedValue(overlapError),
      };
      await expect(
        build(prisma).updateBooking('b1', { notes: 'x' }),
      ).rejects.toMatchObject({ response: { bookedFrom: '07.12.2026 08:30' } });
      expect(lookup).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: { not: 'b1' } }),
        }),
      );
    });

    it('throws the real period from the pre-check in the transactional create', async () => {
      const tx = {
        vehicle: {
          findFirst: jest.fn().mockResolvedValue(null),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        loanerVehicle: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'lv-1',
            active: true,
            status: 'AVAILABLE',
          }),
        },
        customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c1' }) },
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue({
            id: 'o1',
            customer_id: 'c1',
            status: 'IN_PROGRESS',
          }),
        },
        loanerBooking: {
          findFirst: bookingLookup,
          create: jest.fn(),
        },
      };
      await expect(
        build({}).createReservedBookingInTransaction(tx as never, {
          tenantId: 't1',
          siteId: 'site-1',
          loanerVehicleId: 'lv-1',
          customerId: 'c1',
          workshopOrderId: 'o1',
          plannedFrom: '2026-12-07T06:00:00.000Z',
          plannedTo: '2026-12-07T09:00:00.000Z',
        }),
      ).rejects.toMatchObject({
        response: {
          bookedFrom: '07.12.2026 08:30',
          bookedTo: '07.12.2026 19:00',
        },
      });
      expect(tx.loanerBooking.create).not.toHaveBeenCalled();
    });
  });

  it('skips the overlap lookup for unrelated errors', async () => {
    const findFirst = jest.fn();
    await expect(
      service.resolveOverlapPeriod(
        new Error('boom'),
        { loanerBooking: { findFirst } } as never,
        {
          tenantId: 't1',
          vehicleId: 'lv-1',
          from: new Date(),
          to: new Date(),
        },
      ),
    ).resolves.toBeUndefined();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('names the minimum odometer when the return reading is below the handover reading', async () => {
    const prisma = {
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      loanerBooking: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'b1',
          odometer_out: 18450,
          loaner_vehicle: { site_id: 'site-1' },
        }),
      },
    };
    const returnService = new LoanerVehiclesService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('t1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { assertWriteAccess: jest.fn() } as never,
    );
    await expect(
      returnService.returnBooking('b1', { odometerIn: 18000 } as never),
    ).rejects.toMatchObject({
      response: { code: 'LOANER_ODOMETER_IN_INVALID', minOdometer: '18450' },
    });
  });

  it('lists overdue bookings against injected clock', async () => {
    const fixedNow = new Date('2026-10-05T12:00:00.000Z');
    setLoanerNowForTests(fixedNow);

    const prisma = {
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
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
              phone: '+43 664 1234567',
            },
            loaner_vehicle: {
              id: 'lv-1',
              display_name: 'Pool 1',
              site_id: 'site-1',
              vehicle: {
                id: 'veh-1',
                make: 'VW',
                model: 'Polo',
                year: 2020,
                plate: 'W-ERS1UA',
                vin: null,
              },
            },
          },
        ]),
      },
    };

    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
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
    expect(result.data[0].customer?.phone).toBe('+43 664 1234567');
    expect(result.data[0].loanerVehicle?.vehicle).toMatchObject({
      make: 'VW',
      model: 'Polo',
      plate: 'W-ERS1UA',
    });
    expect(prisma.loanerBooking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          planned_to: { lt: fixedNow },
          status: LoanerBookingStatus.HANDED_OVER,
        }),
      }),
    );
    expect(getLoanerNow().toISOString()).toBe(fixedNow.toISOString());
  });

  it('maps the linked workshop order number and scopes the include by tenant relation', async () => {
    const now = new Date('2026-10-05T12:00:00.000Z');
    const row = {
      id: 'booking-1',
      loaner_vehicle_id: 'lv-1',
      workshop_order_id: 'order-uuid',
      customer_id: 'cust-1',
      planned_from: now,
      planned_to: now,
      status: LoanerBookingStatus.RESERVED,
      handed_over_at: null,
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
      createdAt: now,
      updatedAt: now,
      workshop_order: { id: 'order-uuid', order_number: 'WO-2026-0006' },
    };
    const prisma = {
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      loanerBooking: { findMany: jest.fn().mockResolvedValue([row]) },
    };
    const svc = new LoanerVehiclesService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { assertReadAccess: jest.fn() } as never,
    );

    const result = await svc.listBookings();

    expect(result.data[0].workshopOrder).toEqual({
      id: 'order-uuid',
      orderNumber: 'WO-2026-0006',
    });
    expect(prisma.loanerBooking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
        include: expect.objectContaining({
          workshop_order: { select: { id: true, order_number: true } },
        }),
      }),
    );
  });

  it('pages the booking list and reports the next cursor', async () => {
    const mk = (id: string, day: number) => ({
      id,
      planned_from: new Date(Date.UTC(2026, 5, day)),
    });
    const rows = [mk('b3', 3), mk('b2', 2), mk('b1', 1)];
    const prisma = {
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      loanerBooking: { findMany: jest.fn().mockResolvedValue(rows) },
    };
    const svc = new LoanerVehiclesService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { assertReadAccess: jest.fn() } as never,
    );

    const result = await svc.listBookings({ limit: 2, loanerVehicleId: 'v1' });

    expect(prisma.loanerBooking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 3,
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          loaner_vehicle: { site_id: 'site-1' },
          loaner_vehicle_id: 'v1',
        }),
      }),
    );
    expect(result.data).toHaveLength(2);
    expect(
      JSON.parse(
        Buffer.from(result.nextCursor as string, 'base64url').toString(),
      ),
    ).toEqual({ f: rows[1].planned_from.toISOString(), i: 'b2' });
  });

  it('returns every current booking when no limit is sent (no silent cut)', async () => {
    const rows = Array.from({ length: 150 }, (_, i) => ({
      id: `b${i}`,
      planned_from: new Date(Date.UTC(2026, 5, 1, 0, i)),
    }));
    const prisma = {
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      loanerBooking: { findMany: jest.fn().mockResolvedValue(rows) },
    };
    const svc = new LoanerVehiclesService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { assertReadAccess: jest.fn() } as never,
    );

    const result = await svc.listBookings({
      statuses: ['RESERVED', 'HANDED_OVER'],
    });

    expect(result.data).toHaveLength(150);
    expect(result.nextCursor).toBeNull();
    expect(prisma.loanerBooking.findMany).toHaveBeenCalledWith(
      expect.not.objectContaining({ take: expect.anything() }),
    );
  });

  it('lists not-picked-up reservations by planned pickup, not by planned return', async () => {
    const fixedNow = new Date('2026-10-05T12:00:00.000Z');
    setLoanerNowForTests(fixedNow);
    const prisma = {
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      loanerBooking: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const notPickedUpService = new LoanerVehiclesService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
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
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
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
            loaner_vehicle_id: 'loaner-9',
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

    expect(rows[1]?.record_link).toBe(
      '/workshop/loaner-vehicles?vehicle=loaner-9',
    );
    expect(rows.map((row) => [row.entity_id, row.reason, row.due_at])).toEqual([
      ['handed', 'LOANER_RETURN_OVERDUE', new Date('2026-10-04T08:00:00.000Z')],
      [
        'reserved',
        'LOANER_NOT_PICKED_UP',
        new Date('2026-10-02T08:00:00.000Z'),
      ],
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
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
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
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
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
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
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
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
        vehicle: {
          findFirst: jest.fn().mockResolvedValue(null),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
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
  describe('workshop order must match customer and be open (AUT-2005)', () => {
    beforeEach(() =>
      setLoanerNowForTests(new Date('2026-12-20T10:00:00.000Z')),
    );

    const fleetVehicle = { id: 'lv-1', active: true, status: 'AVAILABLE' };
    // Relative to the clock: a booking that has already ended is rejected before the order check.
    const startedYesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const endsTomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const dto = {
      loanerVehicleId: 'lv-1',
      customerId: 'cust-1',
      workshopOrderId: 'wo-1',
      plannedFrom: startedYesterday.toISOString(),
      plannedTo: endsTomorrow.toISOString(),
    };
    // The planned end must not lie in the past: pin "now" before the fixed booking dates.
    beforeEach(() =>
      setLoanerNowForTests(new Date('2026-12-20T00:00:00.000Z')),
    );
    afterEach(() => setLoanerNowForTests(undefined));

    // The booking period is fixed, so "now" must be too (LOANER_PERIOD_END_IN_PAST).
    beforeEach(() =>
      setLoanerNowForTests(new Date('2026-12-21T06:00:00.000Z')),
    );

    function build(order: object | null, existing?: object) {
      const create = jest.fn().mockResolvedValue({ id: 'new-booking' });
      const orderFind = jest.fn().mockResolvedValue(order);
      const prisma = {
        loanerVehicle: { findFirst: jest.fn().mockResolvedValue(fleetVehicle) },
        customer: { findFirst: jest.fn().mockResolvedValue({ id: 'cust-1' }) },
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]), findFirst: orderFind },
        loanerBooking: {
          findFirst: jest
            .fn()
            .mockResolvedValueOnce(existing ?? null)
            .mockResolvedValue(null),
          create,
          updateMany: jest.fn(),
        },
        $transaction: jest.fn(),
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
      return { svc, create, orderFind, prisma };
    }

    const codeOf = (e: unknown) =>
      ((e as BadRequestException).getResponse() as { code?: string }).code;

    it('createBooking rejects an order of another customer', async () => {
      const { svc, create, orderFind } = build({
        id: 'wo-1',
        customer_id: 'other',
        status: 'IN_PROGRESS',
      });
      const error = await svc.createBooking(dto).catch((e: unknown) => e);
      expect(codeOf(error)).toBe(LOANER_ORDER_CUSTOMER_MISMATCH);
      expect(create).not.toHaveBeenCalled();
      expect(orderFind).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            site_id: 'site-1',
          }),
        }),
      );
    });

    it.each(['COMPLETED', 'INVOICED', 'CANCELLED'])(
      'createBooking rejects a %s order',
      async (status) => {
        const { svc, create } = build({
          id: 'wo-1',
          customer_id: 'cust-1',
          status,
        });
        const error = await svc.createBooking(dto).catch((e: unknown) => e);
        expect(codeOf(error)).toBe(LOANER_ORDER_NOT_OPEN);
        expect(create).not.toHaveBeenCalled();
      },
    );

    it('createBooking accepts an open order of the same customer', async () => {
      const { svc, create } = build({
        id: 'wo-1',
        customer_id: 'cust-1',
        status: 'IN_PROGRESS',
      });
      await svc.createBooking(dto);
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ workshop_order_id: 'wo-1' }),
        }),
      );
    });

    it('updateBooking rejects a customer change when the linked order belongs to the old customer', async () => {
      const existing = {
        id: 'b-1',
        loaner_vehicle_id: 'lv-1',
        customer_id: 'cust-1',
        workshop_order_id: 'wo-1',
        status: LoanerBookingStatus.RESERVED,
        planned_from: startedYesterday,
        planned_to: endsTomorrow,
      };
      const { svc, prisma } = build(
        { id: 'wo-1', customer_id: 'cust-1', status: 'IN_PROGRESS' },
        existing,
      );
      (prisma.customer.findFirst as jest.Mock).mockResolvedValue({
        id: 'cust-2',
      });
      const error = await svc
        .updateBooking('b-1', { customerId: 'cust-2' })
        .catch((e: unknown) => e);
      expect(codeOf(error)).toBe(LOANER_ORDER_CUSTOMER_MISMATCH);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('updateBooking allows a customer change that removes the order link', async () => {
      const { svc, prisma } = build(
        { id: 'wo-1', customer_id: 'cust-1', status: 'IN_PROGRESS' },
        {
          id: 'b-1',
          loaner_vehicle_id: 'lv-1',
          customer_id: 'cust-1',
          workshop_order_id: 'wo-1',
          status: LoanerBookingStatus.RESERVED,
          planned_from: startedYesterday,
          planned_to: endsTomorrow,
        },
      );
      (prisma.customer.findFirst as jest.Mock).mockResolvedValue({
        id: 'cust-2',
      });
      (prisma.$transaction as jest.Mock).mockResolvedValue({ id: 'b-1' });
      await svc
        .updateBooking('b-1', { customerId: 'cust-2', workshopOrderId: null })
        .catch(() => undefined);
      expect(prisma.workshopOrder.findFirst).not.toHaveBeenCalled();
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('updateBooking accepts resending the linked order after it was invoiced', async () => {
      const { svc, prisma } = build(
        { id: 'wo-1', customer_id: 'cust-1', status: 'INVOICED' },
        {
          id: 'b-1',
          loaner_vehicle_id: 'lv-1',
          customer_id: 'cust-1',
          workshop_order_id: 'wo-1',
          status: LoanerBookingStatus.RESERVED,
          planned_from: startedYesterday,
          planned_to: endsTomorrow,
        },
      );
      (prisma.$transaction as jest.Mock).mockResolvedValue({ id: 'b-1' });
      await svc
        .updateBooking('b-1', { workshopOrderId: 'wo-1', notes: 'x' })
        .catch(() => undefined);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('updateBooking rejects linking an invoiced order', async () => {
      const existing = {
        id: 'b-1',
        loaner_vehicle_id: 'lv-1',
        customer_id: 'cust-1',
        workshop_order_id: null,
        status: LoanerBookingStatus.RESERVED,
        planned_from: startedYesterday,
        planned_to: endsTomorrow,
      };
      const { svc, prisma } = build(
        { id: 'wo-6', customer_id: 'cust-1', status: 'INVOICED' },
        existing,
      );
      const error = await svc
        .updateBooking('b-1', { workshopOrderId: 'wo-6' })
        .catch((e: unknown) => e);
      expect(codeOf(error)).toBe(LOANER_ORDER_NOT_OPEN);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('createReservedBookingInTransaction rejects an order of another customer', async () => {
      const { svc } = build(null);
      const tx = {
        vehicle: {
          findFirst: jest.fn().mockResolvedValue(null),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        loanerVehicle: { findFirst: jest.fn().mockResolvedValue(fleetVehicle) },
        customer: { findFirst: jest.fn().mockResolvedValue({ id: 'cust-1' }) },
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue({
            id: 'wo-1',
            customer_id: 'other',
            status: 'IN_PROGRESS',
          }),
        },
        loanerBooking: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
        },
      };
      const error = await svc
        .createReservedBookingInTransaction(tx as never, {
          tenantId: 'tenant-1',
          siteId: 'site-1',
          ...dto,
        })
        .catch((e: unknown) => e);
      expect(codeOf(error)).toBe(LOANER_ORDER_CUSTOMER_MISMATCH);
      expect(tx.loanerBooking.create).not.toHaveBeenCalled();
    });
  });

  describe('licence checker at handover (AUT-2010)', () => {
    const dto = {
      odometerOut: 15000,
      fuelOut: 80,
      driverLicenceChecked: true,
      drivers: [{ isCustomer: true, licenceNoExpiry: true }],
    };
    const reserved = {
      id: 'b1',
      loaner_vehicle_id: 'lv-1',
      status: 'RESERVED',
      planned_from: new Date('2020-01-01T08:00:00.000Z'),
      // Still running: an ended reservation needs a new end at hand-over (AUT-4002).
      planned_to: new Date(Date.now() + 86_400_000),
    };

    it.each([
      {
        name: 'explicit employee',
        userId: undefined,
        employee: { id: 'emp-explicit' },
        explicitId: 'emp-explicit',
        expected: 'emp-explicit',
      },
      {
        name: 'employee of the signed-in user',
        userId: 'fb-1',
        employee: { id: 'emp-me' },
        explicitId: undefined,
        expected: 'emp-me',
      },
      {
        name: 'no employee for the signed-in user',
        userId: 'fb-1',
        employee: null,
        explicitId: undefined,
        expected: null,
      },
      {
        name: 'no signed-in user',
        userId: undefined,
        employee: null,
        explicitId: undefined,
        expected: null,
      },
    ])(
      'writes licence_checked_by_id for $name',
      async ({ userId, employee, explicitId, expected }) => {
        const updateMany = jest.fn().mockResolvedValue({ count: 1 });
        const tx = {
          workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
          vehicle: {
            findFirst: jest.fn().mockResolvedValue(null),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
          loanerBookingDriver: { createMany: jest.fn() },
          loanerBooking: {
            updateMany,
            findFirstOrThrow: jest.fn().mockResolvedValue(reserved),
          },
          loanerTermsVersion: { findFirst: jest.fn().mockResolvedValue(null) },
          loanerVehicle: { findFirst: jest.fn().mockResolvedValue(null) },
        };
        const prisma = {
          workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
          user: { findFirst: jest.fn().mockResolvedValue({ id: 'u1' }) },
          employee: { findFirst: jest.fn().mockResolvedValue(employee) },
          loanerBooking: { findFirst: jest.fn().mockResolvedValue(reserved) },
          vehicle: {
            findFirst: jest.fn().mockResolvedValue({ mileage: null }),
          },
          loanerVehicle: {
            findFirst: jest.fn().mockResolvedValue({
              id: 'lv-1',
              vehicle_id: 'v-1',
              active: true,
              status: 'AVAILABLE',
              vehicle: {},
            }),
          },
          $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
        };
        const svc = new LoanerVehiclesService(
          prisma as never,
          {
            getTenantId: jest.fn().mockResolvedValue('t1'),
            getAuthenticatedUser: jest
              .fn()
              .mockReturnValue(userId ? { userId } : undefined),
          } as never,
          { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
          { assertWriteAccess: jest.fn() } as never,
        );

        await svc.handOverBooking('b1', {
          ...dto,
          licenceCheckedById: explicitId,
        });

        expect(updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ licence_checked_by_id: expected }),
          }),
        );
      },
    );

    it('records damage found at hand-over with phase HANDOVER for the tenant (AUT-2014)', async () => {
      const reserved = {
        id: 'b1',
        loaner_vehicle_id: 'lv-1',
        status: 'RESERVED',
        planned_from: new Date('2020-01-01T08:00:00.000Z'),
        // Still running: an ended reservation needs a new end at hand-over (AUT-4002).
        planned_to: new Date(Date.now() + 86_400_000),
        loaner_vehicle: { vehicle_id: 'v-1' },
      };
      const createMany = jest.fn().mockResolvedValue({ count: 1 });
      const tx = {
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
        vehicle: {
          findFirst: jest.fn().mockResolvedValue(null),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        loanerBookingDriver: { createMany: jest.fn() },
        loanerBooking: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirstOrThrow: jest.fn().mockResolvedValue(reserved),
        },
        loanerTermsVersion: { findFirst: jest.fn().mockResolvedValue(null) },
        loanerVehicle: { findFirst: jest.fn().mockResolvedValue(null) },
        loanerVehicleDamage: { createMany },
      };
      const prisma = {
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
        user: { findFirst: jest.fn().mockResolvedValue({ id: 'u1' }) },
        employee: { findFirst: jest.fn().mockResolvedValue(null) },
        loanerBooking: { findFirst: jest.fn().mockResolvedValue(reserved) },
        vehicle: { findFirst: jest.fn().mockResolvedValue({ mileage: null }) },
        loanerVehicle: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'lv-1',
            vehicle_id: 'v-1',
            active: true,
            status: 'AVAILABLE',
            vehicle: {},
          }),
        },
        $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
      };
      const svc = new LoanerVehiclesService(
        prisma as never,
        {
          getTenantId: jest.fn().mockResolvedValue('t1'),
          getAuthenticatedUser: jest.fn().mockReturnValue(undefined),
        } as never,
        { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
        { assertWriteAccess: jest.fn() } as never,
      );

      await svc.handOverBooking('b1', {
        odometerOut: 100,
        fuelOut: 80,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
        newDamages: [{ zone: 'ROOF', note: 'Delle Dach' }],
      });

      expect(createMany.mock.calls[0][0].data).toEqual([
        expect.objectContaining({
          tenant_id: 't1',
          loaner_vehicle_id: 'lv-1',
          booking_id: 'b1',
          phase: 'HANDOVER',
          zone: 'ROOF',
        }),
      ]);
    });
  });
});

describe('LoanerVehiclesService.handOverBooking early hand-over (AUT-2019)', () => {
  const now = new Date('2030-01-10T08:00:00.000Z');
  const plannedFrom = new Date('2030-01-11T08:30:00.000Z');
  const plannedTo = new Date('2030-01-11T19:00:00.000Z');
  const dto = {
    odometerOut: 100,
    fuelOut: 80,
    driverLicenceChecked: true,
    drivers: [{ isCustomer: true, licenceNoExpiry: true }],
  };

  afterEach(() => setLoanerNowForTests(undefined));

  function setup(
    overlap: { planned_from: Date; planned_to: Date } | null,
    from = plannedFrom,
  ) {
    setLoanerNowForTests(now);
    const reserved = {
      id: 'b1',
      loaner_vehicle_id: 'lv-1',
      status: 'RESERVED',
      planned_from: from,
      planned_to: plannedTo,
      loaner_vehicle: { vehicle_id: 'v-1' },
    };
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      loanerBookingDriver: { createMany: jest.fn() },
      loanerBooking: {
        updateMany,
        findFirst: jest.fn().mockResolvedValue(overlap),
        findFirstOrThrow: jest.fn().mockResolvedValue(reserved),
      },
      loanerTermsVersion: { findFirst: jest.fn().mockResolvedValue(null) },
      loanerVehicle: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const prisma = {
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'u1' }) },
      employee: { findFirst: jest.fn().mockResolvedValue(null) },
      loanerBooking: { findFirst: jest.fn().mockResolvedValue(reserved) },
      vehicle: { findFirst: jest.fn().mockResolvedValue({ mileage: null }) },
      loanerVehicle: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'lv-1',
          vehicle_id: 'v-1',
          active: true,
          status: 'AVAILABLE',
          vehicle: {},
        }),
      },
      $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
    };
    const svc = new LoanerVehiclesService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('t1'),
        getAuthenticatedUser: jest.fn().mockReturnValue(undefined),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { assertWriteAccess: jest.fn() } as never,
    );
    return { svc, updateMany, tx, prisma };
  }

  it('asks for confirmation when the start is more than 2 h ahead and writes nothing', async () => {
    const { svc, updateMany, prisma } = setup(null);

    await expect(svc.handOverBooking('b1', dto)).rejects.toMatchObject({
      response: {
        code: 'LOANER_EARLY_HANDOVER_CONFIRM_REQUIRED',
        plannedFrom: '11.01.2030 09:30',
      },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('moves planned_from to the hand-over time once confirmed', async () => {
    const { svc, updateMany } = setup(null);

    await svc.handOverBooking('b1', { ...dto, confirmEarlyHandover: true });

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          handed_over_at: now,
          planned_from: now,
        }),
      }),
    );
  });

  it('reports an overlap caused by the earlier start and does not hand over', async () => {
    const { svc, updateMany, tx } = setup({
      planned_from: new Date('2030-01-10T12:00:00.000Z'),
      planned_to: new Date('2030-01-10T18:00:00.000Z'),
    });

    await expect(
      svc.handOverBooking('b1', { ...dto, confirmEarlyHandover: true }),
    ).rejects.toMatchObject({
      response: {
        code: 'LOANER_BOOKING_OVERLAP',
        bookedFrom: '10.01.2030 13:00',
        bookedTo: '10.01.2030 19:00',
      },
    });
    expect(tx.loanerBooking.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { not: 'b1' },
          planned_to: { gt: now },
          planned_from: { lt: plannedTo },
        }),
      }),
    );
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('checks open orders up to a new return date given at hand-over (AUT-3996)', async () => {
    const { svc, updateMany, prisma } = setup(null, now);
    prisma.workshopOrder.findMany.mockResolvedValue([
      {
        vehicle_id: 'v-1',
        order_number: 'WA-9',
        status: 'SCHEDULED',
        scheduled_start_at: new Date('2030-01-12T08:00:00.000Z'),
        scheduled_end_at: new Date('2030-01-12T12:00:00.000Z'),
      },
    ] as never);

    await expect(
      svc.handOverBooking('b1', {
        ...dto,
        plannedTo: '2030-01-13T19:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      response: { code: 'LOANER_VEHICLE_OPEN_ORDER', orderNumber: 'WA-9' },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('keeps planned_from and needs no confirmation within 2 h of the start', async () => {
    const { svc, updateMany } = setup(
      null,
      new Date('2030-01-10T09:30:00.000Z'),
    );

    await svc.handOverBooking('b1', dto);

    const data = updateMany.mock.calls[0][0].data;
    expect(data.handed_over_at).toEqual(now);
    expect(data).not.toHaveProperty('planned_from');
  });
});

describe('LoanerVehiclesService.markNoShow before the planned pickup (AUT-2350)', () => {
  const now = new Date('2030-01-10T08:00:00.000Z');

  afterEach(() => setLoanerNowForTests(undefined));

  function setup(status: string) {
    setLoanerNowForTests(now);
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const tx = { loanerBooking: { updateMany } };
    const prisma = {
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      loanerBooking: {
        findFirst: jest.fn().mockResolvedValue({ id: 'b1', status }),
      },
      $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
    };
    const svc = new LoanerVehiclesService(
      prisma as never,
      { getTenantId: jest.fn().mockResolvedValue('t1') } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { assertWriteAccess: jest.fn() } as never,
    );
    return { svc, updateMany };
  }

  it('only updates reservations whose planned start has passed', async () => {
    const { svc, updateMany } = setup('RESERVED');
    await expect(svc.markNoShow('b1')).rejects.toMatchObject({
      response: { code: 'LOANER_NO_SHOW_TOO_EARLY' },
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        status: 'RESERVED',
        planned_from: { lt: now },
        tenant_id: 't1',
        loaner_vehicle: { site_id: 'site-1' },
      }),
      data: { status: 'NO_SHOW' },
    });
  });

  it.each([
    ['CANCELLED', 'LOANER_ALREADY_RETURNED'],
    ['HANDED_OVER', 'LOANER_INVALID_HANDOVER_STATE'],
  ] as const)(
    'keeps the state error for a %s booking instead of the too-early code',
    async (status, code) => {
      const { svc } = setup(status);
      await expect(svc.markNoShow('b1')).rejects.toMatchObject({
        response: { code },
      });
    },
  );
});

describe('LoanerVehiclesService.listFleet scope (AUT-3977)', () => {
  it('reads only the vehicles of the tenant and site the search runs on', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new LoanerVehiclesService(
      { loanerVehicle: { findMany } } as never,
      {
        getTenantId: jest.fn().mockResolvedValue('t-1'),
        getAuthenticatedUser: () => undefined,
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('s-1') } as never,
      { assertReadAccess: jest.fn() } as never,
    );
    await service.listFleet({});

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 't-1',
          site_id: 's-1',
          active: true,
          ...fleetListHolderFilter('t-1'),
        },
      }),
    );
  });
});
