import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { TyreStorageService } from './tyre-storage.service.js';
import { TyreStorageClock } from './tyre-storage.clock.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { siteDay } from '../common/i18n/vienna-date-time.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../common/services/site-context.service.js';

describe('TyreStorageService', () => {
  const tenantId = '00000000-0000-0000-0000-000000000001';
  const siteId = '00000000-0000-0000-0000-000000000002';
  const userId = '00000000-0000-0000-0000-000000000003';
  const customerId = '00000000-0000-0000-0000-000000000004';
  const locationId = '00000000-0000-0000-0000-000000000005';
  const otherLocationId = '00000000-0000-0000-0000-000000000007';
  const setId = '00000000-0000-0000-0000-000000000006';

  let service: TyreStorageService;
  let mockPrisma: any;
  let mockTenantContext: any;
  let mockSiteContext: any;
  let clock: TyreStorageClock;

  beforeEach(() => {
    clock = new TyreStorageClock();
    mockTenantContext = {
      getTenantId: jest.fn().mockResolvedValue(tenantId),
      getAuthenticatedUser: jest
        .fn()
        .mockReturnValue({ userId, role: 'ADMIN' }),
      hasRole: jest.fn().mockReturnValue(true),
      isOfficeUser: jest.fn().mockReturnValue(true),
      getMembership: jest.fn().mockReturnValue({ role: 'ADMIN' }),
    };
    mockSiteContext = {
      getSiteId: jest.fn().mockResolvedValue(siteId),
    };
    const storedTyreSets: any[] = [];
    mockPrisma = {
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: any) => Promise<any>) =>
          cb(mockPrisma),
        ),
      customer: {
        findFirst: jest.fn().mockResolvedValue({ id: customerId }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ locale: 'de' }),
      },
      vehicle: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      storageLocation: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue({
          id: locationId,
          site_id: siteId,
          type: 'customer_storage',
        }),
      },
      tyreStorageSettings: {
        findFirst: jest.fn().mockResolvedValue({
          due_for_swap_days: 30,
          winter_swap_month: 10,
          winter_swap_day: 15,
          summer_swap_month: 4,
          summer_swap_day: 15,
        }),
        upsert: jest.fn().mockResolvedValue({
          due_for_swap_days: 30,
          winter_swap_month: 10,
          winter_swap_day: 15,
          summer_swap_month: 4,
          summer_swap_day: 15,
        }),
      },
      tyreSetDisposal: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      tyreSetPreparation: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      tyreSetSequence: {
        upsert: jest.fn().mockResolvedValue({ current: 1 }),
      },
      tyreSet: {
        create: jest.fn().mockImplementation(async ({ data }: any) => {
          const row = {
            id: setId,
            tenant_id: tenantId,
            site_id: siteId,
            customer_id: data.customer_id,
            vehicle_id: data.vehicle_id ?? null,
            location_id: data.location_id ?? null,
            label: data.label,
            season: data.season,
            tyre_count: data.tyre_count ?? 4,
            rim_type: data.rim_type ?? null,
            brand: data.brand ?? null,
            model: data.model ?? null,
            dimension: data.dimension ?? null,
            dot_codes: data.dot_codes ?? [],
            tread_depth_mm_json: data.tread_depth_mm_json ?? null,
            condition_notes: data.condition_notes ?? null,
            status: data.status ?? 'IN_STORAGE', // column default
            stored_since: data.stored_since ?? null,
            planned_swap_on: data.planned_swap_on ?? null,
            bin_label: data.bin_label ?? null,
            customer: {
              first_name: 'Max',
              last_name: 'Muster',
              phone: null,
              email: null,
            },
            vehicle: null,
            location: data.location_id ? { code: 'RACK-1' } : null,
            events: [],
          };
          storedTyreSets.push(row);
          return row;
        }),
        findFirst: jest.fn().mockImplementation(async ({ where }: any) => {
          const row = storedTyreSets.find(
            (s) =>
              (!where?.id || s.id === where.id) &&
              (!where?.tenant_id || s.tenant_id === where.tenant_id) &&
              (!where?.site_id || s.site_id === where.site_id),
          );
          if (!row?.storage_fee_line_item_id) return row ?? null;
          // The relation the fee state is read from: the line's order.
          const order = await mockPrisma.workshopOrder.findFirst({});
          return {
            ...row,
            storage_fee_line: {
              workshop_task: { workshop_order: { status: order.status } },
            },
          };
        }),
        updateMany: jest
          .fn()
          .mockImplementation(async ({ where, data }: any) => {
            const match = storedTyreSets.find(
              (s) =>
                s.id === where.id &&
                (where.status === undefined || s.status === where.status) &&
                (where.location_id === undefined ||
                  s.location_id === where.location_id) &&
                (where.bin_label === undefined ||
                  s.bin_label === where.bin_label),
            );
            if (!match) return { count: 0 };
            // Like Prisma, an undefined field leaves the column unchanged.
            Object.assign(
              match,
              Object.fromEntries(
                Object.entries(data).filter(([, value]) => value !== undefined),
              ),
            );
            if (data.location_id !== undefined) {
              match.location = data.location_id ? { code: 'RACK-1' } : null;
            }
            return { count: 1 };
          }),
        update: jest.fn().mockImplementation(async ({ where, data }: any) => {
          const match = storedTyreSets.find((s) => s.id === where.id);
          if (!match) return null;
          for (const [key, val] of Object.entries(data)) {
            if (val !== undefined) match[key] = val;
          }
          return match;
        }),
        findMany: jest.fn().mockImplementation(async ({ where }: any) => {
          return storedTyreSets.filter(
            (s) =>
              (!where?.status || s.status === where.status) &&
              (!where?.tenant_id || s.tenant_id === where.tenant_id),
          );
        }),
        count: jest.fn().mockResolvedValue(0),
      },
      tyreSetEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      tyreMeasurement: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
    };

    service = new TyreStorageService(
      mockPrisma,
      mockTenantContext,
      mockSiteContext,
      clock,
    );
  });

  describe('create', () => {
    it('sets status NEW and creates no check-in event when created without location', async () => {
      const result = await service.create({
        customerId,
        label: 'Summer Set',
        season: 'SUMMER',
      });

      expect(mockPrisma.tyreSet.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          status: 'NEW',
          location_id: null,
          stored_since: null,
        }),
      });
      expect(mockPrisma.tyreSetEvent.create).not.toHaveBeenCalled();
      expect(result.status).toBe('NEW');
      expect(result.locationId).toBeNull();
      const persisted = await mockPrisma.tyreSet.findFirst({
        where: { id: result.id },
      });
      expect(persisted?.status).toBe('NEW');
    });

    it('sets status IN_STORAGE and records a CHECK_IN event when location is supplied', async () => {
      const result = await service.create({
        customerId,
        label: 'Winter Set',
        season: 'WINTER',
        locationId,
        binLabel: 'B-1',
      });

      expect(mockPrisma.tyreSet.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          status: 'IN_STORAGE',
          location_id: locationId,
          stored_since: expect.any(Date),
        }),
      });
      expect(mockPrisma.tyreSetEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          event_type: 'CHECK_IN',
          to_location_id: locationId,
        }),
      });
      expect(mockPrisma.tyreSet.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ number: 'TS-000001' }),
      });
      expect(result.status).toBe('IN_STORAGE');
      expect(result.locationId).toBe(locationId);
      const persisted = await mockPrisma.tyreSet.findFirst({
        where: { id: result.id },
      });
      expect(persisted?.status).toBe('IN_STORAGE');
    });

    it('stores the local day when a set is created at 00:30 on the first of a month (AUT-4469)', async () => {
      clock.setOverride(new Date('2026-06-30T22:30:00.000Z'));

      await service.create({
        customerId,
        label: 'Night',
        season: 'WINTER',
        locationId,
        binLabel: 'B-1',
      });

      expect(mockPrisma.tyreSet.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          stored_since: new Date('2026-07-01T00:00:00.000Z'),
        }),
      });
      clock.setOverride(null);
    });
  });

  describe('number of wheels (AUT-4180)', () => {
    const measuredPair = (['RL', 'RR'] as const).map((position) => ({
      position,
      treadMiddleMm: 5,
      season: 'WINTER' as const,
    }));

    it('refuses a number that differs from the measured wheels', async () => {
      await expect(
        service.create({
          customerId,
          label: 'Pair',
          season: 'WINTER',
          tyreCount: 4,
          wheels: measuredPair,
        }),
      ).rejects.toMatchObject({
        response: { code: 'TYRE_SET_COUNT_MISMATCH' },
      });
      expect(mockPrisma.tyreSet.create).not.toHaveBeenCalled();
    });

    it('keeps four as the default without measured wheels', async () => {
      await service.create({ customerId, label: 'Plain', season: 'WINTER' });

      expect(mockPrisma.tyreSet.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ tyre_count: 4 }),
      });
    });
  });

  describe('coded 422 answers (AUT-2477)', () => {
    it('refuses a check-in without locationId with TYRE_SET_LOCATION_REQUIRED', async () => {
      await service.create({ customerId, label: 'No Fach', season: 'WINTER' });
      await expect(service.checkIn(setId, {})).rejects.toMatchObject({
        response: { code: 'TYRE_SET_LOCATION_REQUIRED' },
      });
    });

    describe('location type (AUT-2662)', () => {
      const binRow = { id: otherLocationId, site_id: siteId, type: 'bin' };

      it('refuses create with a non-tyre-storage location', async () => {
        mockPrisma.storageLocation.findFirst.mockResolvedValueOnce(binRow);
        await expect(
          service.create({
            customerId,
            label: 'Bin',
            season: 'WINTER',
            locationId: otherLocationId,
          }),
        ).rejects.toMatchObject({
          response: { code: 'TYRE_LOCATION_TYPE_INVALID' },
        });
        expect(mockPrisma.tyreSet.create).not.toHaveBeenCalled();
      });

      it('refuses check-in into a bin and leaves the set unchanged', async () => {
        await service.create({ customerId, label: 'Bin', season: 'WINTER' });
        mockPrisma.storageLocation.findFirst.mockResolvedValueOnce(binRow);
        await expect(
          service.checkIn(setId, { locationId: otherLocationId }),
        ).rejects.toMatchObject({
          response: { code: 'TYRE_LOCATION_TYPE_INVALID' },
        });
        const set = await service.findOne(setId);
        expect(set.status).toBe('NEW');
        expect(set.locationId ?? null).toBeNull();
      });

      it('refuses move into a bin and keeps the old location', async () => {
        await service.create({ customerId, label: 'Bin', season: 'WINTER' });
        await service.checkIn(setId, { locationId });
        mockPrisma.storageLocation.findFirst.mockResolvedValueOnce(binRow);
        await expect(
          service.move(setId, { locationId: otherLocationId }),
        ).rejects.toMatchObject({
          response: { code: 'TYRE_LOCATION_TYPE_INVALID' },
        });
        const set = await service.findOne(setId);
        expect(set.status).toBe('IN_STORAGE');
        expect(set.locationId).toBe(locationId);
      });

      it('still reports a location of another site as TYRE_LOCATION_WRONG_SITE', async () => {
        await service.create({ customerId, label: 'Bin', season: 'WINTER' });
        mockPrisma.storageLocation.findFirst.mockResolvedValueOnce(null);
        await expect(
          service.checkIn(setId, { locationId: otherLocationId }),
        ).rejects.toMatchObject({
          response: { code: 'TYRE_LOCATION_WRONG_SITE' },
        });
      });

      it('accepts check-in into a customer_storage location', async () => {
        await service.create({ customerId, label: 'Ok', season: 'WINTER' });
        const result = await service.checkIn(setId, { locationId });
        expect(result.status).toBe('IN_STORAGE');
      });
    });

    it('refuses a vehicle of another customer with TYRE_SET_VEHICLE_CUSTOMER_MISMATCH', async () => {
      mockPrisma.vehicle.findFirst.mockResolvedValueOnce({
        id: '00000000-0000-0000-0000-0000000000v1',
        customer_id: '00000000-0000-0000-0000-0000000000c9',
      });
      await expect(
        service.create({
          customerId,
          label: 'Foreign vehicle',
          season: 'WINTER',
          vehicleId: '00000000-0000-0000-0000-0000000000v1',
        }),
      ).rejects.toMatchObject({
        response: { code: 'TYRE_SET_VEHICLE_CUSTOMER_MISMATCH' },
      });
    });
  });

  describe('rim type (AUT-4164)', () => {
    const base = { customerId, label: 'Rims', season: 'WINTER' as const };

    it.each([
      ['nobody said', undefined, null],
      ['tyres only', 'NONE' as const, 'NONE'],
    ])('stores the rim type on create when %s', async (_name, sent, stored) => {
      const set = await service.create({ ...base, rimType: sent });
      expect(set.rimType).toBe(stored);
    });

    it('takes the rim type of a check-in and keeps it when none is sent', async () => {
      await service.create(base);
      const stored = await service.checkIn(setId, {
        locationId,
        rimType: 'STEEL',
      });
      expect(stored.rimType).toBe('STEEL');
      await service.checkOut(setId, {});
      expect((await service.checkIn(setId, { locationId })).rimType).toBe(
        'STEEL',
      );
    });

    it('ignores a rim type on a check-out', async () => {
      await service.create({ ...base, rimType: 'ALLOY' });
      await service.checkIn(setId, { locationId });
      const out = await service.checkOut(setId, { rimType: 'STEEL' });
      expect(out.rimType).toBe('ALLOY');
    });
  });

  describe('checkIn and checkOut lifecycle', () => {
    it('checks in a NEW tyre set into storage', async () => {
      await service.create({
        customerId,
        label: 'Set 1',
        season: 'SUMMER',
      });

      const result = await service.checkIn(setId, { locationId });

      expect(mockPrisma.tyreSet.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          id: setId,
          status: 'NEW',
          location_id: null,
        }),
        data: expect.objectContaining({
          status: 'IN_STORAGE',
          location_id: locationId,
        }),
      });
      expect(mockPrisma.tyreSetEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          event_type: 'CHECK_IN',
          to_location_id: locationId,
        }),
      });
      expect(result.status).toBe('IN_STORAGE');
      expect(result.locationId).toBe(locationId);
      const persisted = await mockPrisma.tyreSet.findFirst({
        where: { id: setId },
      });
      expect(persisted?.status).toBe('IN_STORAGE');
    });

    describe('next swap day (summer 15.04., winter 15.10.)', () => {
      beforeEach(() => clock.setOverride(new Date('2026-11-20T10:00:00Z')));
      afterEach(() => clock.setOverride(null));

      it.each([
        ['SUMMER', '2027-04-15'],
        ['WINTER', '2027-10-15'],
      ] as const)(
        'replaces the stored plannedSwapOn on check-out of a %s set with %s',
        async (season, expected) => {
          await service.create({
            customerId,
            label: 'Set 1',
            season,
            locationId,
            plannedSwapOn: '2026-11-20',
          });

          const result = await service.checkOut(setId, {});

          expect(result.plannedSwapOn).toBe(expected);
        },
      );

      it('derives the next swap day again on re-check-in of an on-vehicle set', async () => {
        await service.create({
          customerId,
          label: 'Set 1',
          season: 'SUMMER',
          locationId,
        });
        await service.checkOut(setId, {});
        expect(
          (await mockPrisma.tyreSet.findFirst({ where: { id: setId } }))
            ?.planned_swap_on,
        ).toEqual(new Date('2027-04-15T00:00:00Z'));

        clock.setOverride(new Date('2027-04-20T10:00:00Z'));
        const result = await service.checkIn(setId, { locationId });

        expect(result.plannedSwapOn).toBe('2028-04-15');
      });

      it('never derives a past day from a backdated occurredAt', async () => {
        await service.create({
          customerId,
          label: 'Set 1',
          season: 'SUMMER',
          locationId,
        });

        const result = await service.checkOut(setId, {
          occurredAt: '2026-01-10T10:00:00Z',
        });

        expect(result.plannedSwapOn).toBe('2027-04-15');
      });

      it('re-derives plannedSwapOn on season change and preserves it when season is unchanged', async () => {
        const created = await service.create({
          customerId,
          label: 'Set 1',
          season: 'SUMMER',
          locationId,
          plannedSwapOn: '2027-05-20',
        });
        expect(created.plannedSwapOn).toBe('2027-05-20');

        const labelOnly = await service.update(created.id, {
          label: 'Set 1 renamed',
          season: 'SUMMER',
        });
        expect(labelOnly.plannedSwapOn).toBe('2027-05-20');

        const seasonChanged = await service.update(created.id, {
          season: 'WINTER',
        });
        expect(seasonChanged.plannedSwapOn).toBe('2027-10-15');

        const manualOverride = await service.update(created.id, {
          plannedSwapOn: '2027-11-05',
        });
        expect(manualOverride.plannedSwapOn).toBe('2027-11-05');
      });
    });

    it('checks out an IN_STORAGE tyre set resulting in ON_VEHICLE status', async () => {
      await service.create({
        customerId,
        label: 'Set 1',
        season: 'SUMMER',
        locationId,
      });

      const result = await service.checkOut(setId, {});

      expect(mockPrisma.tyreSet.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          id: setId,
          status: 'IN_STORAGE',
          location_id: locationId,
        }),
        data: expect.objectContaining({
          status: 'ON_VEHICLE',
          location_id: null,
        }),
      });
      expect(mockPrisma.tyreSetEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          event_type: 'CHECK_OUT',
          to_location_id: null,
        }),
      });
      expect(result.status).toBe('ON_VEHICLE');
      expect(result.locationId).toBeNull();
      const persisted = await mockPrisma.tyreSet.findFirst({
        where: { id: setId },
      });
      expect(persisted?.status).toBe('ON_VEHICLE');
    });

    it('keeps stored_since and bin_label on checkout so the last bin is reusable', async () => {
      await service.create({
        customerId,
        label: 'Set 1',
        season: 'SUMMER',
        locationId,
        binLabel: 'B-1',
      });
      const storedSince = (
        await mockPrisma.tyreSet.findFirst({ where: { id: setId } })
      )?.stored_since;

      await service.checkOut(setId, {});

      const persisted = await mockPrisma.tyreSet.findFirst({
        where: { id: setId },
      });
      expect(persisted?.location_id).toBeNull();
      expect(persisted?.bin_label).toBe('B-1');
      expect(persisted?.stored_since).toEqual(storedSince);
    });
  });

  describe('listDueForSwap next workshop order (AUT-1123)', () => {
    const dueRow = (n: number) => ({
      id: `set-${n}`,
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: `veh-${n}`,
      customer_id: customerId,
      status: 'IN_STORAGE',
      season: 'WINTER',
      planned_swap_on: new Date('2026-01-01T00:00:00.000Z'),
      dot_codes: [],
      customer: {
        first_name: 'Max',
        last_name: 'Muster',
        phone: null,
        email: null,
      },
      vehicle: { plate: `P-${n}` },
      location: { code: 'R1' },
    });

    beforeEach(() => {
      mockPrisma.workshopOrder = { findMany: jest.fn().mockResolvedValue([]) };
      mockPrisma.tyreMeasurement = {
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([]),
      };
    });

    it('loads open orders for 20 due rows with one workshop-order query', async () => {
      mockPrisma.tyreSet.findMany.mockResolvedValue(
        Array.from({ length: 20 }, (_, i) => dueRow(i)),
      );
      mockPrisma.workshopOrder.findMany.mockResolvedValue([
        {
          id: 'o-late',
          order_number: 'WO-2',
          vehicle_id: 'veh-1',
          scheduled_start_at: new Date('2026-12-02T08:00:00.000Z'),
        },
        {
          id: 'o-first',
          order_number: 'WO-1',
          vehicle_id: 'veh-1',
          scheduled_start_at: new Date('2026-12-01T08:00:00.000Z'),
        },
      ]);

      const { data } = await service.listDueForSwap();

      expect(mockPrisma.workshopOrder.findMany).toHaveBeenCalledTimes(1);
      const where = mockPrisma.workshopOrder.findMany.mock.calls[0][0].where;
      expect(where.site_id).toBe(siteId);
      expect(where.status).toEqual({
        in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'],
      });
      expect(where.vehicle_id.in).toHaveLength(20);
      expect(data[1].nextWorkshopOrder?.orderNumber).toBe('WO-2');
      expect(data[0].nextWorkshopOrder).toBeNull();
    });

    it('returns null when the vehicle has no open scheduled order', async () => {
      mockPrisma.tyreSet.findMany.mockResolvedValue([dueRow(0)]);

      const { data } = await service.listDueForSwap();

      expect(data[0].nextWorkshopOrder).toBeNull();
    });
  });

  describe('listDueForSwap', () => {
    it('queries only IN_STORAGE sets, excluding NEW sets', async () => {
      mockPrisma.tyreSet.findMany.mockResolvedValue([]);

      await service.listDueForSwap();

      expect(mockPrisma.tyreSet.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'IN_STORAGE',
          }),
        }),
      );
    });
  });

  describe('binLabel normalization and location actions (AUT-1126)', () => {
    it('trims and uppercases binLabel on create and update, turning empty into null', async () => {
      const created = await service.create({
        customerId,
        label: 'Norm Set',
        season: 'WINTER',
        locationId,
        binLabel: '  a3 ',
      });
      expect(created.binLabel).toBe('A3');

      const updated = await service.update(created.id, { binLabel: ' b2 ' });
      expect(updated.binLabel).toBe('B2');

      const cleared = await service.update(created.id, { binLabel: '   ' });
      expect(cleared.binLabel).toBeNull();
    });

    it('clears kept binLabel when checkIn submits empty binLabel', async () => {
      await service.create({
        customerId,
        label: 'Re-Einlagern Set',
        season: 'WINTER',
        locationId,
        binLabel: 'A3',
      });
      const checkedOut = await service.checkOut(setId, {});
      expect(checkedOut.binLabel).toBe('A3');

      const reCheckedIn = await service.checkIn(setId, {
        locationId,
        binLabel: '',
      });
      expect(reCheckedIn.binLabel).toBeNull();
    });

    it('rejects move to the same rack and same Fach with 4xx', async () => {
      await service.create({
        customerId,
        label: 'Same Bin Move',
        season: 'WINTER',
        locationId,
        binLabel: 'A3',
      });

      await expect(
        service.move(setId, { locationId, binLabel: ' a3 ' }),
      ).rejects.toMatchObject({
        response: { code: 'TYRE_MOVE_DESTINATION_SAME' },
      });
    });

    it.each([
      [
        'another rack without a Fach clears the old one',
        otherLocationId,
        undefined,
        null,
      ],
      ['another rack with the new Fach', otherLocationId, ' c-02 ', 'C-02'],
      ['the same rack with a changed Fach', locationId, 'A4', 'A4'],
    ])(
      'move to %s (set and event)',
      async (_name, target, binLabel, expected) => {
        await service.create({
          customerId,
          label: 'Move Fach',
          season: 'WINTER',
          locationId,
          binLabel: 'A3',
        });
        const moved = await service.move(setId, {
          locationId: target,
          binLabel,
        });
        expect(moved.locationId).toBe(target);
        expect(moved.binLabel).toBe(expected);
        expect(mockPrisma.tyreSetEvent.create).toHaveBeenLastCalledWith({
          data: expect.objectContaining({
            event_type: 'MOVED',
            bin_label: expected,
          }),
        });
      },
    );

    it('throws ConflictException with TYRE_SET_STATE_CHANGED on concurrent state change', async () => {
      await service.create({
        customerId,
        label: 'Race Set',
        season: 'WINTER',
        locationId,
        binLabel: 'A3',
      });
      mockPrisma.tyreSet.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(service.checkOut(setId, {})).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'TYRE_SET_STATE_CHANGED',
        }),
      });
    });

    it('excludes checked-out ON_VEHICLE set with kept binLabel A3 from listDueForSwap', async () => {
      await service.create({
        customerId,
        label: 'Checked-Out Set',
        season: 'WINTER',
        locationId,
        binLabel: 'A3',
        plannedSwapOn: siteDay(clock.now()),
      });

      const dueBefore = await service.listDueForSwap();
      expect(dueBefore.data).toHaveLength(1);
      expect(dueBefore.data[0].binLabel).toBe('A3');

      const checkedOut = await service.checkOut(setId, {});
      expect(checkedOut.status).toBe('ON_VEHICLE');
      expect(checkedOut.locationId).toBeNull();
      expect(checkedOut.binLabel).toBe('A3');

      const dueAfter = await service.listDueForSwap();
      expect(dueAfter.data).toEqual([]);
      expect(mockPrisma.tyreSet.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'IN_STORAGE',
          }),
        }),
      );
    });

    it('shows migrated IN_STORAGE sets in listDueForSwap with their planned_swap_on', async () => {
      const dueDate = new Date(clock.now());
      dueDate.setUTCDate(dueDate.getUTCDate() + 5);
      const expectedSwapOn = dueDate.toISOString().slice(0, 10);

      mockPrisma.tyreSet.findMany.mockResolvedValueOnce([
        {
          id: 'migrated-set-1',
          tenant_id: tenantId,
          customer_id: customerId,
          vehicle_id: null,
          site_id: siteId,
          location_id: null,
          location: null,
          label: 'Migrated Winter Set',
          season: 'WINTER',
          tyre_count: 4,
          rim_type: 'ALLOY',
          brand: 'Synthetic Tyres',
          model: 'Snow Example',
          dimension: '205/55 R16',
          dot_codes: ['1024'],
          tread_depth_mm_json: { FL: 6.5, FR: 6.4, RL: 6.2, RR: 6.1 },
          condition_notes: null,
          status: 'IN_STORAGE',
          stored_since: new Date('2026-04-10T00:00:00.000Z'),
          planned_swap_on: dueDate,
          bin_label: 'Shelf B-99',
          customer: {
            first_name: 'Max',
            last_name: 'Muster',
            phone: null,
            email: null,
          },
          vehicle: null,
        },
      ]);

      const due = await service.listDueForSwap();
      expect(due.data).toHaveLength(1);
      expect(due.data[0]).toMatchObject({
        id: 'migrated-set-1',
        status: 'IN_STORAGE',
        binLabel: 'Shelf B-99',
        plannedSwapOn: expectedSwapOn,
      });
    });
  });

  describe('binOccupancy (AUT-2095)', () => {
    it('lists IN_STORAGE sets of the same bin, scoped to tenant, site and rack', async () => {
      mockPrisma.tyreSet.findMany
        .mockResolvedValueOnce([{ bin_label: 'R-01' }, { bin_label: 'R-03' }])
        .mockResolvedValueOnce([
          {
            id: setId,
            number: 'TS-000004',
            customer: { first_name: 'Max', last_name: 'Mustermann' },
          },
        ]);

      const result = await service.binOccupancy({
        locationId,
        binLabel: ' r-01 ',
        excludeSetId: userId,
      });

      expect(result).toEqual({
        occupants: [
          { id: setId, number: 'TS-000004', customerName: 'Max Mustermann' },
        ],
        suggestedBinLabel: 'R-02',
      });
      expect(mockPrisma.tyreSet.findMany.mock.calls[1][0].where).toEqual({
        tenant_id: tenantId,
        site_id: siteId,
        location_id: locationId,
        status: 'IN_STORAGE',
        id: { not: userId },
        bin_label: { in: ['R-01'] },
      });
    });

    it('never suggests the own bin of the set that is moved (AUT-4187)', async () => {
      mockPrisma.tyreSet.findMany
        .mockResolvedValueOnce([{ bin_label: 'P-01' }])
        .mockResolvedValueOnce([{ bin_label: 'P-02' }]);

      const result = await service.binOccupancy({
        locationId,
        movingSetId: setId,
      });

      expect(result.suggestedBinLabel).toBe('P-03');
      expect(mockPrisma.tyreSet.findMany.mock.calls[1][0].where).toEqual({
        tenant_id: tenantId,
        site_id: siteId,
        location_id: locationId,
        status: 'IN_STORAGE',
        id: setId,
      });
    });

    it('never suggests the own bin when the typed prefix is padded differently (AUT-4187)', async () => {
      mockPrisma.tyreSet.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ bin_label: 'R01-01' }])
        .mockResolvedValueOnce([]);

      const result = await service.binOccupancy({
        locationId,
        binLabel: 'R1-02',
        movingSetId: setId,
      });

      expect(result.suggestedBinLabel).toBe('R1-02');
    });

    it('returns no occupants and a suggestion for an empty bin field', async () => {
      mockPrisma.tyreSet.findMany.mockResolvedValueOnce([]);

      const result = await service.binOccupancy({ locationId });

      expect(result).toEqual({ occupants: [], suggestedBinLabel: 'R-01' });
      expect(mockPrisma.tyreSet.findMany).toHaveBeenCalledTimes(1);
    });

    it('rejects roles without tyre storage access', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId,
        role: 'MECHANIC',
      });

      await expect(service.binOccupancy({ locationId })).rejects.toThrow(
        'Tyre storage access is not permitted.',
      );
    });
  });

  describe('exportDueForSwapCsv (AUT-1121)', () => {
    function mockDueRow(
      overrides: {
        season?: 'WINTER' | 'SUMMER' | 'ALL_SEASON';
        label?: string;
        phone?: string | null;
        firstName?: string;
        email?: string | null;
      } = {},
    ) {
      mockPrisma.tyreSet.findMany.mockResolvedValue([
        {
          id: setId,
          tenant_id: tenantId,
          site_id: siteId,
          customer_id: customerId,
          vehicle_id: null,
          location_id: locationId,
          label: overrides.label ?? 'Winterräder W-1130QA',
          season: overrides.season ?? 'WINTER',
          tyre_count: 4,
          rim_type: 'NONE',
          brand: null,
          model: null,
          dimension: null,
          dot_codes: [],
          tread_depth_mm_json: null,
          condition_notes: null,
          status: 'IN_STORAGE',
          stored_since: clock.now(),
          planned_swap_on: clock.now(),
          bin_label: 'B-4',
          customer: {
            first_name: overrides.firstName ?? 'Max',
            last_name: 'Muster',
            phone: overrides.phone ?? '+43650113001',
            email: overrides.email ?? 'max@example.com',
          },
          vehicle: { plate: 'W-1130QA' },
          location: { code: 'RACK-A' },
        },
      ]);
    }

    function firstRowFields(csv: string): string[] {
      return csv.split('\n')[1].split(',');
    }

    it('exports the German season label and the E.164 phone without a leading apostrophe', async () => {
      mockDueRow();

      const fields = firstRowFields(await service.exportDueForSwapCsv());

      expect(fields[1]).toBe('Winter');
      expect(fields[4]).toBe('+43650113001');
    });

    it('exports the English season label when the locale is en', async () => {
      mockDueRow({ season: 'SUMMER' });

      const fields = firstRowFields(await service.exportDueForSwapCsv('en'));

      expect(fields[1]).toBe('Summer');
    });

    it('exports All-season for an ALL_SEASON set in English', async () => {
      mockDueRow({ season: 'ALL_SEASON' });

      const fields = firstRowFields(await service.exportDueForSwapCsv('en'));

      expect(fields[1]).toBe('All-season');
    });

    it('falls back to the user locale when no explicit locale is given', async () => {
      mockDueRow({ season: 'SUMMER' });
      mockPrisma.user.findUnique.mockResolvedValueOnce({ locale: 'en' });

      const fields = firstRowFields(await service.exportDueForSwapCsv());

      expect(fields[1]).toBe('Summer');
    });

    it('keeps the formula guard for values starting with =, @ or +SUM(', async () => {
      mockDueRow({
        label: '+SUM(1)',
        firstName: '=cmd',
        email: '@SUM(1)',
      });

      const fields = firstRowFields(await service.exportDueForSwapCsv());

      expect(fields[0]).toBe("'+SUM(1)");
      expect(fields[3]).toBe("'=cmd Muster");
      expect(fields[5]).toBe("'@SUM(1)");
    });

    it('does not treat a phone with an appended formula as a phone number', async () => {
      mockDueRow({ phone: '+43650113001=HYPERLINK("x")' });

      const csv = await service.exportDueForSwapCsv();

      expect(csv).toContain(`"'+43650113001=HYPERLINK(""x"")"`);
    });
  });
  describe('storage fee (AUT-2099)', () => {
    const orderId = '00000000-0000-0000-0000-000000000007';
    const feeSettings = {
      due_for_swap_days: 30,
      winter_swap_month: 10,
      winter_swap_day: 15,
      summer_swap_month: 4,
      summer_swap_day: 15,
      storage_fee_grace_weeks: 6,
      storage_fee_cents: 4500,
      storage_fee_description: 'Einlagerung Saison',
    };

    beforeEach(() => {
      clock.setOverride(new Date('2026-11-20T10:00:00Z'));
      mockPrisma.tyreStorageSettings.upsert.mockResolvedValue(feeSettings);
      mockPrisma.tyreStorageSettings.findFirst.mockResolvedValue(feeSettings);
      mockPrisma.$queryRaw = jest.fn().mockResolvedValue([]);
      mockPrisma.workshopOrder = {
        findFirst: jest.fn().mockResolvedValue({
          id: orderId,
          vehicle_id: null,
          status: 'INTAKE',
        }),
      };
      mockPrisma.workshopTask = {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'task-1',
            title: 'Service',
            sequence: 0,
            cost_bearer: 'CUSTOMER',
            line_items: [],
          },
        ]),
        create: jest.fn().mockResolvedValue({ id: 'task-own' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      };
      mockPrisma.workshopTaskLineItem = {
        create: jest.fn().mockResolvedValue({ id: 'line-1' }),
      };
      mockPrisma.invoice = { findMany: jest.fn().mockResolvedValue([]) };
      mockPrisma.tenant = {
        findUnique: jest.fn().mockResolvedValue({ default_locale: 'de' }),
      };
    });

    afterEach(() => clock.setOverride(null));

    it('puts the fee on the order as a FEE line and remembers the season on the set', async () => {
      await service.create({ customerId, label: 'Set 1', season: 'WINTER' });

      const result = await service.checkIn(setId, {
        locationId,
        workshopOrderId: orderId,
        billStorageFee: true,
      });

      expect(mockPrisma.workshopTaskLineItem.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: tenantId,
          workshop_task_id: 'task-1',
          type: 'FEE',
          item_no: 'EINL',
          description: 'Einlagerung Saison, Winter 2026/27',
          cost_bearer: 'CUSTOMER',
        }),
        select: { id: true },
      });
      expect(
        mockPrisma.workshopTaskLineItem.create.mock.calls[0][0].data.unit_price.toString(),
      ).toBe('45');
      expect(result.storageFeePeriod).toBe('2026-W');
      expect(mockPrisma.workshopTask.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'task-1',
          tenant_id: tenantId,
          workshop_order: { site_id: expect.any(String) },
        },
        data: { line_items_version: { increment: 1 } },
      });
    });

    it('creates an own task when the order has only a warranty task', async () => {
      mockPrisma.workshopTask.findMany.mockResolvedValue([
        {
          id: 'task-1',
          title: 'Getriebe',
          sequence: 2,
          cost_bearer: 'WARRANTY',
          line_items: [],
        },
      ]);
      await service.create({ customerId, label: 'Set 1', season: 'WINTER' });
      await service.checkIn(setId, {
        locationId,
        workshopOrderId: orderId,
        billStorageFee: true,
      });

      expect(mockPrisma.tenant.findUnique).toHaveBeenCalledWith({
        where: { id: tenantId },
        select: { default_locale: true },
      });
      expect(mockPrisma.workshopTask.create).toHaveBeenCalledWith({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          title: 'Reifeneinlagerung',
          sequence: 3,
        },
        select: { id: true },
      });
      expect(
        mockPrisma.workshopTaskLineItem.create.mock.calls[0][0].data,
      ).toMatchObject({
        workshop_task_id: 'task-own',
        cost_bearer: 'CUSTOMER',
      });
    });

    it('adds no line when the fee is not requested', async () => {
      await service.create({ customerId, label: 'Set 1', season: 'WINTER' });
      await service.checkIn(setId, { locationId, workshopOrderId: orderId });
      expect(mockPrisma.workshopTaskLineItem.create).not.toHaveBeenCalled();
    });

    it('rejects billing without a configured fee', async () => {
      mockPrisma.tyreStorageSettings.upsert.mockResolvedValue({
        ...feeSettings,
        storage_fee_cents: null,
      });
      await service.create({ customerId, label: 'Set 1', season: 'WINTER' });
      await expect(
        service.checkIn(setId, {
          locationId,
          workshopOrderId: orderId,
          billStorageFee: true,
        }),
      ).rejects.toMatchObject({
        response: { code: 'TYRE_FEE_NOT_CONFIGURED' },
      });
      expect(mockPrisma.workshopTaskLineItem.create).not.toHaveBeenCalled();
    });

    it('rejects billing without a workshop order', async () => {
      await service.create({ customerId, label: 'Set 1', season: 'WINTER' });
      await expect(
        service.checkIn(setId, { locationId, billStorageFee: true }),
      ).rejects.toMatchObject({
        response: { code: 'TYRE_FEE_ORDER_REQUIRED' },
      });
    });

    it('tells which sets still owe a fee, and nobody without fee access (AUT-4694)', async () => {
      await service.create({ customerId, label: 'Set 1', season: 'WINTER' });
      const due = await service.checkIn(setId, { locationId });
      expect(due.storageFeeOpen).toBe(true);
      await service.checkOut(setId, {});
      const paid = await service.checkIn(setId, {
        locationId,
        workshopOrderId: orderId,
        billStorageFee: true,
      });
      expect(paid.storageFeeOpen).toBe(false);

      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId,
        role: 'TECH',
      });
      const floor = await service.findOne(setId);
      expect(floor).not.toHaveProperty('storageFeeOpen');
    });

    it('rejects a second fee for the same season', async () => {
      await service.create({ customerId, label: 'Set 1', season: 'WINTER' });
      const body = {
        locationId,
        workshopOrderId: orderId,
        billStorageFee: true,
      };
      await service.checkIn(setId, body);
      await service.checkOut(setId, {});
      await expect(service.checkIn(setId, body)).rejects.toMatchObject({
        response: { code: 'TYRE_FEE_ALREADY_BILLED' },
      });
      expect(mockPrisma.workshopTaskLineItem.create).toHaveBeenCalledTimes(1);
    });

    it('does not bill an invoiced order', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        id: orderId,
        vehicle_id: null,
        status: 'INVOICED',
      });
      await service.create({ customerId, label: 'Set 1', season: 'WINTER' });
      await expect(
        service.checkIn(setId, {
          locationId,
          workshopOrderId: orderId,
          billStorageFee: true,
        }),
      ).rejects.toMatchObject({
        response: { code: 'TYRE_FEE_ORDER_NOT_OPEN' },
      });
      expect(mockPrisma.workshopTaskLineItem.create).not.toHaveBeenCalled();
    });

    it('bills the fee when the set is created into storage with an order', async () => {
      const created = await service.create({
        customerId,
        label: 'Set 1',
        season: 'WINTER',
        locationId,
        workshopOrderId: orderId,
        billStorageFee: true,
      });
      expect(mockPrisma.workshopTaskLineItem.create).toHaveBeenCalledTimes(1);
      expect(created.storageFeePeriod).toBe('2026-W');
    });

    it('rejects billing on a check-out', async () => {
      await service.create({ customerId, label: 'Set 1', season: 'WINTER' });
      await service.checkIn(setId, { locationId });
      await expect(
        service.checkOut(setId, {
          workshopOrderId: orderId,
          billStorageFee: true,
        }),
      ).rejects.toMatchObject({ response: { code: 'TYRE_FEE_CHECK_IN_ONLY' } });
    });

    it.each(['MECHANIC', 'VIEWER'])(
      'forbids %s to change the fee settings and to bill (403)',
      async (role) => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          userId,
          role,
        });
        await expect(
          service.updateSettings({
            summerSwapMonth: 4,
            summerSwapDay: 15,
            winterSwapMonth: 10,
            winterSwapDay: 15,
            dueForSwapDays: 30,
            storageFeeCents: 6000,
          }),
        ).rejects.toThrow(ForbiddenException);
        await expect(
          service.checkIn(setId, {
            locationId,
            workshopOrderId: orderId,
            billStorageFee: true,
          }),
        ).rejects.toThrow(ForbiddenException);
        expect(mockPrisma.tyreStorageSettings.upsert).not.toHaveBeenCalledWith(
          expect.objectContaining({
            update: expect.objectContaining({ storage_fee_cents: 6000 }),
          }),
        );
      },
    );

    describe('billing a set that is already in storage (AUT-4159)', () => {
      const bill = () =>
        service.billStorageFee(setId, { workshopOrderId: orderId });

      beforeEach(async () => {
        await service.create({
          customerId,
          label: 'Set 1',
          season: 'WINTER',
          locationId,
        });
        mockPrisma.tyreSetEvent.create.mockClear();
      });

      it('puts the fee on the order without a new check-in', async () => {
        const result = await bill();

        expect(result.storageFeePeriod).toBe('2026-W');
        expect(mockPrisma.workshopTaskLineItem.create).toHaveBeenCalledTimes(1);
        expect(mockPrisma.tyreSetEvent.create).not.toHaveBeenCalled();
      });

      it('refuses a second valid fee in the same season (409)', async () => {
        await bill();

        await expect(bill()).rejects.toMatchObject({
          response: { code: 'TYRE_FEE_ALREADY_BILLED' },
        });
        expect(mockPrisma.workshopTaskLineItem.create).toHaveBeenCalledTimes(1);
      });

      it('bills again once the order of the fee is cancelled', async () => {
        await bill();
        // Lookups in call order: the set's old fee line, the new order, the old line under the lock.
        mockPrisma.workshopOrder.findFirst
          .mockResolvedValueOnce({ status: 'CANCELLED' })
          .mockResolvedValueOnce({ id: orderId, vehicle_id: null })
          .mockResolvedValueOnce({ status: 'CANCELLED' });

        await bill();

        expect(mockPrisma.workshopTaskLineItem.create).toHaveBeenCalledTimes(2);
      });

      it('refuses a set that is not in storage', async () => {
        await service.checkOut(setId, {});

        await expect(bill()).rejects.toMatchObject({
          response: { code: 'TYRE_FEE_SET_NOT_STORED' },
        });
        expect(mockPrisma.workshopTaskLineItem.create).not.toHaveBeenCalled();
      });

      it('does not find a set of another tenant (404)', async () => {
        mockTenantContext.getTenantId.mockResolvedValue('other-tenant');

        await expect(bill()).rejects.toThrow(NotFoundException);
        expect(mockPrisma.workshopTaskLineItem.create).not.toHaveBeenCalled();
      });

      it.each(['TECH', 'MECHANIC', 'VIEWER'])(
        'forbids %s (403)',
        async (role) => {
          mockTenantContext.getAuthenticatedUser.mockReturnValue({
            userId,
            role,
          });

          await expect(bill()).rejects.toThrow(ForbiddenException);
          expect(mockPrisma.workshopTaskLineItem.create).not.toHaveBeenCalled();
        },
      );
    });

    it('saves the fee settings and clears the text when empty', async () => {
      await service.updateSettings({
        summerSwapMonth: 4,
        summerSwapDay: 15,
        winterSwapMonth: 10,
        winterSwapDay: 15,
        dueForSwapDays: 30,
        storageFeeCents: 6000,
        storageFeeDescription: '  ',
      });
      expect(mockPrisma.tyreStorageSettings.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: expect.objectContaining({
            storage_fee_cents: 6000,
            storage_fee_description: null,
          }),
        }),
      );
    });
  });
});
