import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  VehicleInventoryRole,
  VehicleStockStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  assertNoLiveOrderForVehicle,
  assertOrderRetargetingPrerequisites,
  buildWorkshopCustomerSearchWhere,
  buildVehicleSearchWhere,
  buildWorkshopOrderFindAllWhere,
  buildWorkshopOrderOrderBy,
  buildWorkshopOrderRetargetData,
  buildWorkshopOrderScheduleUpdateData,
  computeCustomerId,
  createNewIntakeVehicle,
  DEFAULT_PAGE_SIZE,
  executeBasicOrderUpdate,
  executeCreateOrder,
  executeFindAllWorkshopOrders,
  executeFindOneWorkshopOrder,
  executeRegisterIntake,
  executeSearchWorkshop,
  LIVE_ORDER_STATUSES,
  insertWorkshopOrder,
  MAX_PAGE_SIZE,
  pickClosestScheduledOrder,
  reserveStockPrepVehicle,
  resolveFindAllPagination,
  resolveIntakeVehicle,
  tryPromoteScheduledOrder,
  updateExistingIntakeVehicle,
  validateCreateOrderInput,
  validateCreatePrerequisites,
  validateStockPrepVehicle,
} from './workshop-intake.helpers.js';
import type { RegisterIntakeDto } from './dto/register-intake.dto.js';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import { ORDER_ESTIMATE_STATE_INCLUDE } from './workshop-order-estimate-state.js';

describe('workshop-intake.helpers', () => {
  describe('resolveFindAllPagination', () => {
    it('uses defaults when page and pageSize are undefined', () => {
      const result = resolveFindAllPagination();
      expect(result).toEqual({
        page: 1,
        pageSize: DEFAULT_PAGE_SIZE,
        skip: 0,
      });
    });

    it('clamps pageSize to MAX_PAGE_SIZE', () => {
      const result = resolveFindAllPagination(2, 500);
      expect(result).toEqual({
        page: 2,
        pageSize: MAX_PAGE_SIZE,
        skip: 100,
      });
    });

    it('handles custom page and pageSize within limits', () => {
      const result = resolveFindAllPagination(3, 10);
      expect(result).toEqual({
        page: 3,
        pageSize: 10,
        skip: 20,
      });
    });

    it('defaults invalid page to 1', () => {
      const result = resolveFindAllPagination(-5, 10);
      expect(result.page).toBe(1);
      expect(result.skip).toBe(0);
    });
  });

  describe('buildWorkshopOrderFindAllWhere', () => {
    it('returns tenant and site scope when search is omitted', () => {
      const where = buildWorkshopOrderFindAllWhere('tenant-1', 'site-1');
      expect(where).toEqual({ tenant_id: 'tenant-1', site_id: 'site-1' });
    });

    it('returns tenant and site scope with search filters across order, customer, vehicle and content', () => {
      const where = buildWorkshopOrderFindAllWhere('tenant-1', 'site-1', 'BMW');
      expect(where).toMatchObject({ tenant_id: 'tenant-1', site_id: 'site-1' });
      const json = JSON.stringify(where.OR);
      for (const field of [
        'order_number',
        'customer',
        'vehicle',
        'reported_issue',
        'mechanic',
        'title',
      ]) {
        expect(json).toContain(`"${field}"`);
      }
    });
  });

  describe('buildWorkshopOrderFindAllWhere plate normalization', () => {
    it.each(['W3301UA', 'w 3301 ua', 'W-3301-UA'])(
      'searches vehicle.plate_normalized for "%s", tenant-scoped',
      (query) => {
        const where = buildWorkshopOrderFindAllWhere(
          'tenant-1',
          'site-1',
          query,
        );
        expect(where.tenant_id).toBe('tenant-1');
        expect(where.site_id).toBe('site-1');
        expect(JSON.stringify(where.OR)).toContain(
          JSON.stringify({ plate_normalized: { contains: 'W3301UA' } }),
        );
      },
    );

    it('skips the normalized plate condition for separator-only input', () => {
      const where = buildWorkshopOrderFindAllWhere('tenant-1', 'site-1', ' - ');
      expect(JSON.stringify(where.OR)).not.toContain('plate_normalized');
    });
  });

  describe('buildWorkshopOrderFindAllWhere words (AUT-2031, AUT-4024)', () => {
    type Words = { AND: Array<{ OR: unknown[] }> };
    const wordsOf = (search: string) => {
      const where = buildWorkshopOrderFindAllWhere('t', 's', search);
      return { where, words: (where.OR![0] as Words).AND };
    };

    it('never searches the order UUID', () => {
      expect(JSON.stringify(wordsOf('4b').where)).not.toContain('"id"');
    });

    it('requires every word, each across all fields', () => {
      const { words } = wordsOf('Wagner  Audi');
      expect(words).toHaveLength(2);
      for (const [index, word] of ['Wagner', 'Audi'].entries()) {
        const json = JSON.stringify(words[index]);
        expect(json).toContain(`"contains":"${word}"`);
        expect(json).toContain('"customer"');
        expect(json).toContain('"vehicle"');
        expect(json).toContain('"reported_issue"');
      }
    });

    it('searches the folded name so "Mueller" finds "Müller"', () => {
      expect(JSON.stringify(wordsOf('Mueller').words)).toContain(
        JSON.stringify({ search_key: { contains: 'muller' } }),
      );
    });

    it.each([
      ['%', String.raw`\\%`],
      ['_', String.raw`\\_`],
    ])('escapes "%s" so it is an ordinary character', (search, escaped) => {
      const json = JSON.stringify(wordsOf(search).where);
      expect(json).toContain(`"contains":"${escaped}"`);
      expect(json).not.toContain(`"contains":"${search}"`);
    });

    it.each(['wo20260072', 'wo 2026 0072'])(
      'reads "%s" as the number wo-2026-0072',
      (search) => {
        expect(wordsOf(search).where.OR).toContainEqual({
          order_number: { contains: 'wo-2026-0072', mode: 'insensitive' },
        });
      },
    );

    it('cuts over-long input and ignores words beyond the eighth', () => {
      expect(wordsOf('a b c d e f g h i j').words).toHaveLength(8);
      expect(JSON.stringify(wordsOf('x'.repeat(3000)).where)).not.toContain(
        'x'.repeat(101),
      );
    });

    it('normalizes 0660 and +43 660 to the same phone_digits key', () => {
      const key = JSON.stringify({
        phone_digits: { contains: '06601234567' },
      });
      expect(JSON.stringify(wordsOf('0660 1234567').where)).toContain(key);
      expect(JSON.stringify(wordsOf('+43 660 1234567').where)).toContain(key);
    });

    it('searches e-mail and keeps tenant and site scope', () => {
      const { where } = wordsOf('a@b.at');
      expect(JSON.stringify(where)).toContain(
        JSON.stringify({ email: { contains: 'a@b.at', mode: 'insensitive' } }),
      );
      expect(where).toMatchObject({ tenant_id: 't', site_id: 's' });
    });
  });

  describe('buildWorkshopOrderOrderBy', () => {
    it('defaults to createdAt desc', () => {
      expect(buildWorkshopOrderOrderBy()).toEqual([
        { createdAt: 'desc' },
        { id: 'asc' },
      ]);
    });

    it('supports status sort', () => {
      expect(buildWorkshopOrderOrderBy('status', 'asc')).toEqual([
        {
          status: 'asc',
        },
        { id: 'asc' },
      ]);
    });

    it('supports orderNo and order_number sort', () => {
      expect(buildWorkshopOrderOrderBy('orderNo', 'asc')).toEqual([
        {
          order_number: 'asc',
        },
        { id: 'asc' },
      ]);
      expect(buildWorkshopOrderOrderBy('order_number', 'desc')).toEqual([
        {
          order_number: 'desc',
        },
        { id: 'asc' },
      ]);
    });

    it('supports id sort', () => {
      expect(buildWorkshopOrderOrderBy('id', 'asc')).toEqual([{ id: 'asc' }]);
    });

    it('supports customer sort', () => {
      expect(buildWorkshopOrderOrderBy('customer', 'desc')).toEqual([
        {
          customer: { last_name: 'desc' },
        },
        { id: 'asc' },
      ]);
    });

    it('supports vehicle sort', () => {
      expect(buildWorkshopOrderOrderBy('vehicle', 'asc')).toEqual([
        {
          vehicle: { make: 'asc' },
        },
        { id: 'asc' },
      ]);
    });
  });

  describe('buildVehicleSearchWhere', () => {
    it('builds tenant-isolated vehicle search filter', () => {
      const where = buildVehicleSearchWhere('tenant-1', 'ABC');
      expect(where).toEqual({
        tenant_id: 'tenant-1',
        decommissioned_at: null,
        OR: [
          { vin: { contains: 'ABC', mode: 'insensitive' } },
          { plate: { contains: 'ABC', mode: 'insensitive' } },
          { plate_normalized: { contains: 'ABC' } },
          { make: { contains: 'ABC', mode: 'insensitive' } },
          { model: { contains: 'ABC', mode: 'insensitive' } },
          { AND: [{ search_key: { contains: 'abc' } }] },
        ],
      });
    });

    it('matches make and model together, word by word and without accents (AUT-3924)', () => {
      const where = buildVehicleSearchWhere('tenant-1', 'Škoda Octavia');
      expect(where.OR).toContainEqual({
        AND: [
          { search_key: { contains: 'skoda' } },
          { search_key: { contains: 'octavia' } },
        ],
      });
    });

    it('adds no word branch for a one-letter word', () => {
      const where = buildVehicleSearchWhere('tenant-1', 'Audi A');
      expect(JSON.stringify(where.OR)).not.toContain('search_key');
    });

    it('adds the vehicles of a matching order number', () => {
      const where = buildVehicleSearchWhere('tenant-1', '0062', ['veh-1']);
      expect(where.OR).toContainEqual({ id: { in: ['veh-1'] } });
    });
  });

  describe('buildVehicleSearchWhere plate normalization', () => {
    it.each(['W 12345 AB', 'W12345AB', 'w12345ab', 'w-12345ab', '12345'])(
      'searches plate_normalized for "%s", tenant-scoped',
      (query) => {
        const where = buildVehicleSearchWhere('tenant-1', query);
        expect(where.tenant_id).toBe('tenant-1');
        expect(where.OR).toContainEqual({
          plate_normalized: {
            contains: query.replace(/[ -]/g, '').toUpperCase(),
          },
        });
      },
    );

    it('skips the normalized plate condition for separator-only input', () => {
      const where = buildVehicleSearchWhere('tenant-1', ' - ');
      expect(JSON.stringify(where.OR)).not.toContain('plate_normalized');
    });
  });

  describe('buildWorkshopCustomerSearchWhere', () => {
    it('never offers the walk-in customer (AUT-3368)', () => {
      expect(
        buildWorkshopCustomerSearchWhere('tenant-1', 'Laufkundschaft'),
      ).toMatchObject({ is_walk_in: false });
    });

    it.each([undefined, ''])('does not throw for %p', (query) => {
      const where = buildWorkshopCustomerSearchWhere(
        'tenant-1',
        query as string | undefined,
      );
      expect(where.tenant_id).toBe('tenant-1');
    });

    it('builds tenant-isolated customer filter for non-uuid', () => {
      const where = buildWorkshopCustomerSearchWhere('tenant-1', 'Doe');
      expect(where).toEqual({
        tenant_id: 'tenant-1',
        is_walk_in: false,
        OR: [
          { first_name: { contains: 'Doe', mode: 'insensitive' } },
          { last_name: { contains: 'Doe', mode: 'insensitive' } },
          { company_name: { contains: 'Doe', mode: 'insensitive' } },
          { phone: { contains: 'Doe', mode: 'insensitive' } },
          { email: { contains: 'Doe', mode: 'insensitive' } },
        ],
      });
    });

    it.each(['0664 1234567', '06641234567', '+43 664 1234567', '664 1234567'])(
      'matches phone_digits for %s',
      (query) => {
        const where = buildWorkshopCustomerSearchWhere('tenant-1', query);
        const digits = query.startsWith('664') ? '6641234567' : '06641234567';
        expect(where.tenant_id).toBe('tenant-1');
        expect(where.OR).toEqual(
          expect.arrayContaining([
            {
              OR: [
                { phone_digits: { contains: digits } },
                { further_phone_digits: { contains: digits } },
              ],
            },
          ]),
        );
      },
    );

    it('searches the email, also partially', () => {
      const where = buildWorkshopCustomerSearchWhere('tenant-1', 'max@ex');
      expect(where.OR).toEqual(
        expect.arrayContaining([
          { email: { contains: 'max@ex', mode: 'insensitive' } },
        ]),
      );
      expect(where.tenant_id).toBe('tenant-1');
    });

    it('includes id match if query is a uuid', () => {
      const uuid = '12345678-1234-1234-1234-123456789abc';
      const where = buildWorkshopCustomerSearchWhere('tenant-1', uuid);
      expect(where.OR).toEqual(
        expect.arrayContaining([{ id: { equals: uuid } }]),
      );
    });
  });

  describe('pickClosestScheduledOrder', () => {
    it('picks the order scheduled closest to current time', () => {
      const now = Date.now();
      const order1 = {
        id: '1',
        scheduled_start_at: new Date(now + 1000 * 60 * 60),
      };
      const order2 = {
        id: '2',
        scheduled_start_at: new Date(now + 1000 * 60 * 10),
      };
      const order3 = {
        id: '3',
        scheduled_start_at: new Date(now - 1000 * 60 * 5),
      };

      const closest = pickClosestScheduledOrder([order1, order2, order3]);
      expect(closest.id).toBe('3');
    });

    it('handles orders with null scheduled_start_at', () => {
      const now = Date.now();
      const order1 = { id: '1', scheduled_start_at: null };
      const order2 = {
        id: '2',
        scheduled_start_at: new Date(now + 1000 * 60 * 10),
      };

      const closest = pickClosestScheduledOrder([order1, order2]);
      expect(closest.id).toBe('2');
    });
  });

  describe('validateCreateOrderInput', () => {
    it('AUT-3912: accepts missing km and fuel only for values ticked not readable', () => {
      const base = { vehicleId: 'v-1', customerId: 'c-1' };
      expect(() =>
        validateCreateOrderInput(
          { ...base, odometerUnreadable: true, fuelLevelUnreadable: true },
          false,
        ),
      ).not.toThrow();
      expect(() =>
        validateCreateOrderInput({ ...base, odometerUnreadable: true }, false),
      ).toThrow('odometer and fuelLevel are required');
    });

    it('throws BadRequestException if not scheduled and odometer or fuelLevel is missing', () => {
      expect(() =>
        validateCreateOrderInput(
          {
            vehicleId: 'v-1',
            status: WorkshopOrderStatus.INTAKE,
            fuelLevel: 50,
          },
          false,
        ),
      ).toThrow(BadRequestException);

      expect(() =>
        validateCreateOrderInput(
          {
            vehicleId: 'v-1',
            status: WorkshopOrderStatus.INTAKE,
            odometer: 1000,
          },
          false,
        ),
      ).toThrow(BadRequestException);
    });

    it('passes a §57a order without odometer and fuelLevel (nothing is invented)', () => {
      expect(() =>
        validateCreateOrderInput(
          { vehicleId: 'v-1', createPickerlTask: true },
          false,
        ),
      ).not.toThrow();
    });

    it('passes if scheduled even if odometer/fuelLevel are omitted', () => {
      expect(() =>
        validateCreateOrderInput(
          {
            vehicleId: 'v-1',
            status: WorkshopOrderStatus.SCHEDULED,
          },
          true,
        ),
      ).not.toThrow();
    });

    it.each([
      {
        name: 'stock prep without fuelLevel passes',
        dto: { purpose: WorkshopOrderPurpose.STOCK_PREP, odometer: 21800 },
        throws: false,
      },
      {
        name: 'stock prep without odometer is rejected',
        dto: { purpose: WorkshopOrderPurpose.STOCK_PREP },
        throws: true,
      },
      {
        name: 'customer repair without fuelLevel is rejected',
        dto: { purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR, odometer: 1 },
        throws: true,
      },
    ])('$name', ({ dto, throws }) => {
      const run = () =>
        validateCreateOrderInput({ vehicleId: 'v-1', ...dto }, false);
      if (throws) {
        expect(run).toThrow(BadRequestException);
      } else {
        expect(run).not.toThrow();
      }
    });

    it('passes if not scheduled but odometer and fuelLevel are provided', () => {
      expect(() =>
        validateCreateOrderInput(
          {
            vehicleId: 'v-1',
            status: WorkshopOrderStatus.INTAKE,
            odometer: 12000,
            fuelLevel: 80,
          },
          false,
        ),
      ).not.toThrow();
    });
  });

  describe('validateStockPrepVehicle', () => {
    it('throws if inventory_role is not USED', () => {
      expect(() =>
        validateStockPrepVehicle({
          inventory_role: VehicleInventoryRole.CUSTOMER,
          stock_status: VehicleStockStatus.IN_STOCK,
        }),
      ).toThrow(BadRequestException);
    });

    it('throws if stock_status is not IN_STOCK or RESERVED', () => {
      expect(() =>
        validateStockPrepVehicle({
          inventory_role: VehicleInventoryRole.USED,
          stock_status: VehicleStockStatus.SOLD,
        }),
      ).toThrow(BadRequestException);
    });

    it('passes if USED and IN_STOCK', () => {
      expect(() =>
        validateStockPrepVehicle({
          inventory_role: VehicleInventoryRole.USED,
          stock_status: VehicleStockStatus.IN_STOCK,
        }),
      ).not.toThrow();
    });

    it('passes if USED and RESERVED', () => {
      expect(() =>
        validateStockPrepVehicle({
          inventory_role: VehicleInventoryRole.USED,
          stock_status: VehicleStockStatus.RESERVED,
        }),
      ).not.toThrow();
    });
  });

  describe('buildWorkshopOrderRetargetData', () => {
    it('retains existing values when dto fields are undefined', () => {
      const existing = {
        reported_issue: 'Clutch slip',
        notes: 'Priority',
        mechanic_id: 'm-1',
        scheduled_start_at: new Date('2026-10-01T08:00:00Z'),
        scheduled_end_at: new Date('2026-10-01T10:00:00Z'),
      };
      const data = buildWorkshopOrderRetargetData(existing, {
        siteId: 'site-2',
        bayId: 'bay-2',
      });
      expect(data).toEqual({
        site_id: 'site-2',
        bay_id: 'bay-2',
        staging_location_id: null,
        reported_issue: 'Clutch slip',
        notes: 'Priority',
        mechanic_id: 'm-1',
        scheduled_start_at: existing.scheduled_start_at,
        scheduled_end_at: existing.scheduled_end_at,
      });
    });

    it('applies updated values from dto when provided', () => {
      const existing = {
        reported_issue: 'Old issue',
        notes: 'Old notes',
        mechanic_id: 'm-old',
        scheduled_start_at: null,
        scheduled_end_at: null,
      };
      const startStr = '2026-10-02T09:00:00.000Z';
      const endStr = '2026-10-02T11:00:00.000Z';
      const data = buildWorkshopOrderRetargetData(existing, {
        siteId: 'site-2',
        bayId: 'bay-2',
        reportedIssue: 'New issue',
        notes: 'New notes',
        mechanicId: 'm-new',
        scheduledStartAt: startStr,
        scheduledEndAt: endStr,
      });
      expect(data).toEqual({
        site_id: 'site-2',
        bay_id: 'bay-2',
        staging_location_id: null,
        reported_issue: 'New issue',
        notes: 'New notes',
        mechanic_id: 'm-new',
        scheduled_start_at: new Date(startStr),
        scheduled_end_at: new Date(endStr),
      });
    });
  });

  describe('buildWorkshopOrderScheduleUpdateData', () => {
    it('builds schedule update payload combining dto and schedule data', () => {
      const scheduleData = {
        bayId: 'bay-1',
        mechanicId: 'mech-1',
        start: new Date('2026-10-01T09:00:00Z'),
        end: new Date('2026-10-01T11:00:00Z'),
      };
      const data = buildWorkshopOrderScheduleUpdateData(
        { reportedIssue: 'Updated issue', notes: 'Updated notes' },
        scheduleData,
      );
      expect(data).toEqual({
        reported_issue: 'Updated issue',
        notes: 'Updated notes',
        bay_id: 'bay-1',
        mechanic_id: 'mech-1',
        scheduled_start_at: scheduleData.start,
        scheduled_end_at: scheduleData.end,
      });
    });
  });

  describe('assertOrderRetargetingPrerequisites', () => {
    const mockTenantContext = {
      getAuthenticatedUser: jest.fn().mockReturnValue({ userId: 'fb-user-1' }),
    } as any;

    it('throws UnprocessableEntityException if order status is not SCHEDULED', async () => {
      const prisma = {
        user: { findUnique: jest.fn() },
        tenantMember: { findFirst: jest.fn() },
        siteMembership: { findFirst: jest.fn() },
        bay: { findFirst: jest.fn() },
      } as any;

      await expect(
        assertOrderRetargetingPrerequisites({
          prisma,
          tenantContext: mockTenantContext,
          tenantId: 'tenant-1',
          existing: { status: WorkshopOrderStatus.INTAKE },
          dto: { siteId: 'site-2', bayId: 'bay-1' },
        }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('throws UnprocessableEntityException if bayId is missing', async () => {
      const prisma = {
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'u-1' }) },
        tenantMember: {
          findFirst: jest.fn().mockResolvedValue({ id: 'tm-1' }),
        },
        siteMembership: {
          findFirst: jest.fn().mockResolvedValue({ id: 'sm-1' }),
        },
        bay: { findFirst: jest.fn() },
      } as any;

      await expect(
        assertOrderRetargetingPrerequisites({
          prisma,
          tenantContext: mockTenantContext,
          tenantId: 'tenant-1',
          existing: { status: WorkshopOrderStatus.SCHEDULED },
          dto: { siteId: 'site-2' },
        }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('throws UnprocessableEntityException if target bay does not exist on site', async () => {
      const prisma = {
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'u-1' }) },
        tenantMember: {
          findFirst: jest.fn().mockResolvedValue({ id: 'tm-1' }),
        },
        siteMembership: {
          findFirst: jest.fn().mockResolvedValue({ id: 'sm-1' }),
        },
        bay: { findFirst: jest.fn().mockResolvedValue(null) },
      } as any;

      await expect(
        assertOrderRetargetingPrerequisites({
          prisma,
          tenantContext: mockTenantContext,
          tenantId: 'tenant-1',
          existing: { status: WorkshopOrderStatus.SCHEDULED },
          dto: { siteId: 'site-2', bayId: 'bay-nonexistent' },
        }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('passes when order is SCHEDULED and target bay exists', async () => {
      const prisma = {
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'u-1' }) },
        tenantMember: {
          findFirst: jest.fn().mockResolvedValue({ id: 'tm-1' }),
        },
        siteMembership: {
          findFirst: jest.fn().mockResolvedValue({ id: 'sm-1' }),
        },
        bay: { findFirst: jest.fn().mockResolvedValue({ id: 'bay-1' }) },
      } as any;

      await expect(
        assertOrderRetargetingPrerequisites({
          prisma,
          tenantContext: mockTenantContext,
          tenantId: 'tenant-1',
          existing: { status: WorkshopOrderStatus.SCHEDULED },
          dto: { siteId: 'site-2', bayId: 'bay-1' },
        }),
      ).resolves.not.toThrow();
    });
  });

  describe('executeCreateOrder and insertWorkshopOrder', () => {
    it('creates an order via insertWorkshopOrder', async () => {
      const tx = {
        workshopOrder: {
          create: jest
            .fn()
            .mockResolvedValue({ id: 'wo-1', order_number: 'WO-1' }),
        },
        customer: { findFirst: jest.fn().mockResolvedValue(null) },
        vehicle: { findFirst: jest.fn().mockResolvedValue({ mileage: 1000 }) },
      } as any;

      const result = await insertWorkshopOrder({
        tx,
        tenantId: 'tenant-1',
        siteId: 'site-1',
        dto: {
          vehicleId: 'v-1',
          customerId: 'c-1',
          reportedIssue: 'Engine noise',
          notes: 'Urgent',
        },
        purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
        booked: null,
        orderNumber: 'WO-1',
        serviceAdvisorId: null,
      });

      expect(tx.workshopOrder.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tenant_id: 'tenant-1',
            site_id: 'site-1',
            order_number: 'WO-1',
            status: WorkshopOrderStatus.INTAKE,
            customer_id: 'c-1',
            vehicle_id: 'v-1',
          }),
        }),
      );
      expect(result.id).toBe('wo-1');
    });

    it('executes create order context and calls scheduleService when scheduled', async () => {
      const tx = {
        $queryRaw: jest
          .fn()
          .mockResolvedValue([{ id: 'site-1', is_active: true }]),
        site: { findFirst: jest.fn().mockResolvedValue(null) },
        workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
        customer: { findFirst: jest.fn().mockResolvedValue(null) },
        vehicle: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ mileage: null, owner_change_count: 2 }),
        },
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
          create: jest.fn().mockResolvedValue({ id: 'wo-scheduled' }),
        },
      } as any;
      const scheduleService = {
        assertCanBook: jest.fn().mockResolvedValue({
          bayId: 'bay-1',
          mechanicId: 'mech-1',
          start: new Date(),
          end: new Date(),
        }),
      };
      const generateOrderNumber = jest.fn().mockResolvedValue('WO-2026-0005');

      const domainEventStore = { appendInTx: jest.fn() };
      const result = await executeCreateOrder({
        tx,
        serviceAdvisorId: null,
        tenantId: 'tenant-1',
        siteId: 'site-1',
        dto: { vehicleId: 'v-1', customerId: 'c-1' },
        purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
        vehicleId: 'v-1',
        isScheduled: true,
        scheduleService,
        generateOrderNumber,
        domainEventStore,
      });

      expect(domainEventStore.appendInTx).toHaveBeenCalled();

      expect(scheduleService.assertCanBook).toHaveBeenCalled();
      expect(generateOrderNumber).toHaveBeenCalledWith(tx);
      // AUT-4283: a planned order stores the vehicle's count too, but no mileage.
      const { data } = tx.workshopOrder.create.mock.calls[0][0];
      expect(data.vehicle_owner_change_count).toBe(2);
      expect(data).not.toHaveProperty('mileage_before_intake');
      expect(result.id).toBe('wo-scheduled');
    });

    describe('a planned order without a bay (AUT-2836)', () => {
      const buildTx = () =>
        ({
          $queryRaw: jest
            .fn()
            .mockResolvedValue([{ id: 'site-1', is_active: true }]),
          site: { findFirst: jest.fn().mockResolvedValue(null) },
          workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
          customer: { findFirst: jest.fn().mockResolvedValue(null) },
          vehicle: { findFirst: jest.fn().mockResolvedValue(null) },
          workshopOrder: {
            findFirst: jest.fn().mockResolvedValue(null),
            findMany: jest.fn().mockResolvedValue([]),
            create: jest.fn().mockResolvedValue({ id: 'wo-phone' }),
          },
        }) as any;

      const create = (tx: any, startOffsetMs: number) => {
        const start = new Date(Date.now() + startOffsetMs);
        const scheduleService = { assertCanBook: jest.fn() };
        const domainEventStore = { appendInTx: jest.fn() };
        const result = executeCreateOrder({
          tx,
          serviceAdvisorId: null,
          tenantId: 'tenant-1',
          siteId: 'site-1',
          dto: {
            vehicleId: 'v-1',
            customerId: 'c-1',
            status: WorkshopOrderStatus.SCHEDULED,
            scheduledStartAt: start.toISOString(),
            scheduledEndAt: new Date(start.getTime() + 3_600_000).toISOString(),
          },
          purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
          vehicleId: 'v-1',
          isScheduled: true,
          scheduleService,
          generateOrderNumber: jest.fn().mockResolvedValue('WO-2026-0006'),
          domainEventStore,
        });
        return { result, start, scheduleService, domainEventStore };
      };

      it('stores it as SCHEDULED with its slot, without km, fuel or a bay', async () => {
        const tx = buildTx();
        const { result, start, scheduleService, domainEventStore } = create(
          tx,
          24 * 3_600_000,
        );

        await result;

        const data = tx.workshopOrder.create.mock.calls[0][0].data;
        expect(data).toMatchObject({
          status: WorkshopOrderStatus.SCHEDULED,
          bay_id: null,
          mechanic_id: null,
          scheduled_start_at: start,
          odometer: null,
          fuel_level: null,
        });
        expect(scheduleService.assertCanBook).not.toHaveBeenCalled();
        expect(domainEventStore.appendInTx).toHaveBeenCalled();
      });

      it('refuses a start in the past and writes nothing', async () => {
        const tx = buildTx();
        const { result } = create(tx, -24 * 3_600_000);

        await expect(result).rejects.toMatchObject({
          response: { code: 'SCHEDULE_START_IN_PAST' },
        });
        expect(tx.workshopOrder.create).not.toHaveBeenCalled();
      });
    });

    it('promotes scheduled order if not scheduled and scheduled order exists', async () => {
      const scheduledDate = new Date();
      const tx = {
        vehicle: { findFirst: jest.fn().mockResolvedValue({ mileage: 100 }) },
        workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue([]) },
        workshopTask: { findMany: jest.fn().mockResolvedValue([]) },
        $queryRaw: jest
          .fn()
          .mockResolvedValue([{ id: 'site-1', is_active: true }]),
        site: {
          findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
        },
        workshopOrder: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'target-1',
              order_number: 'WO-1',
              scheduled_start_at: scheduledDate,
            },
          ]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirst: jest.fn().mockResolvedValue({
            id: 'target-1',
            status: WorkshopOrderStatus.INTAKE,
          }),
        },
      } as any;

      const result = await executeCreateOrder({
        tx,
        serviceAdvisorId: null,
        tenantId: 'tenant-1',
        siteId: 'site-1',
        dto: { vehicleId: 'v-1', customerId: 'c-1' },
        purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
        vehicleId: 'v-1',
        isScheduled: false,
        scheduleService: { assertCanBook: jest.fn() },
        generateOrderNumber: jest.fn(),
        domainEventStore: { appendInTx: jest.fn() },
      });

      expect(result.id).toBe('target-1');
    });

    it('throws ConflictException if vehicle already has active order', async () => {
      const tx = {
        $queryRaw: jest
          .fn()
          .mockResolvedValue([{ id: 'site-1', is_active: true }]),
        workshopOrder: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest
            .fn()
            .mockResolvedValue({ id: 'live-1', order_number: 'WO-ACTIVE' }),
        },
      } as any;

      const error = await executeCreateOrder({
        tx,
        serviceAdvisorId: null,
        tenantId: 'tenant-1',
        siteId: 'site-1',
        dto: { vehicleId: 'v-1' },
        purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
        vehicleId: 'v-1',
        isScheduled: false,
        scheduleService: { assertCanBook: jest.fn() },
        generateOrderNumber: jest.fn(),
        domainEventStore: { appendInTx: jest.fn() },
      }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        code: 'VEHICLE_HAS_ACTIVE_ORDER',
        message: 'Vehicle already has active order WO-ACTIVE',
        orderId: 'live-1',
        orderNumber: 'WO-ACTIVE',
      });
    });
  });

  describe('reserveStockPrepVehicle', () => {
    it('updates stock status to IN_PREP when in stock', async () => {
      const tx = {
        vehicle: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      } as any;

      await expect(
        reserveStockPrepVehicle(tx, 'tenant-1', 'v-1'),
      ).resolves.not.toThrow();
      expect(tx.vehicle.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'v-1',
          tenant_id: 'tenant-1',
          stock_status: {
            in: [VehicleStockStatus.IN_STOCK, VehicleStockStatus.RESERVED],
          },
        },
        data: { stock_status: VehicleStockStatus.IN_PREP },
      });
    });

    it('throws ConflictException when vehicle cannot be updated', async () => {
      const tx = {
        vehicle: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      } as any;

      await expect(
        reserveStockPrepVehicle(tx, 'tenant-1', 'v-1'),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('validateCreatePrerequisites', () => {
    it('throws NotFoundException when vehicle does not exist', async () => {
      const prisma = {
        vehicle: { findFirst: jest.fn().mockResolvedValue(null) },
      } as any;

      await expect(
        validateCreatePrerequisites(
          prisma,
          'tenant-1',
          { vehicleId: 'v-missing' },
          WorkshopOrderPurpose.CUSTOMER_REPAIR,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when CUSTOMER_REPAIR has no customerId', async () => {
      const prisma = {
        vehicle: { findFirst: jest.fn().mockResolvedValue({ id: 'v-1' }) },
      } as any;

      await expect(
        validateCreatePrerequisites(
          prisma,
          'tenant-1',
          { vehicleId: 'v-1' },
          WorkshopOrderPurpose.CUSTOMER_REPAIR,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when CUSTOMER_REPAIR customer does not exist', async () => {
      const prisma = {
        vehicle: { findFirst: jest.fn().mockResolvedValue({ id: 'v-1' }) },
        customer: { findFirst: jest.fn().mockResolvedValue(null) },
      } as any;

      await expect(
        validateCreatePrerequisites(
          prisma,
          'tenant-1',
          { vehicleId: 'v-1', customerId: 'c-missing' },
          WorkshopOrderPurpose.CUSTOMER_REPAIR,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns vehicle when customer is valid', async () => {
      const prisma = {
        vehicle: { findFirst: jest.fn().mockResolvedValue({ id: 'v-1' }) },
        customer: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'c-1',
            type: 'PRIVATE',
            first_name: 'Pilot',
            last_name: 'Customer',
            address_street: 'Teststraße 1',
            address_zip: '1010',
            address_city: 'Wien',
          }),
        },
      } as any;

      const result = await validateCreatePrerequisites(
        prisma,
        'tenant-1',
        { vehicleId: 'v-1', customerId: 'c-1' },
        WorkshopOrderPurpose.CUSTOMER_REPAIR,
      );
      expect(result.vehicle.id).toBe('v-1');
    });
  });

  describe('computeCustomerId', () => {
    it('returns customerId when customer exists', async () => {
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c-1' }) },
      } as any;

      const id = await computeCustomerId(
        prisma,
        'tenant-1',
        asFake<RegisterIntakeDto>({ customerId: 'c-1' }),
      );
      expect(id).toBe('c-1');
    });

    it('refuses to register a vehicle for the walk-in customer (AUT-3368)', async () => {
      const prisma = {
        customer: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ id: 'walk-in', is_walk_in: true }),
        },
      } as any;

      await expect(
        computeCustomerId(
          prisma,
          'tenant-1',
          asFake<RegisterIntakeDto>({ customerId: 'walk-in' }),
        ),
      ).rejects.toMatchObject({
        response: { code: 'WALK_IN_CUSTOMER_PROTECTED' },
      });
    });

    it('throws NotFoundException when customerId does not exist', async () => {
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: { findFirst: jest.fn().mockResolvedValue(null) },
      } as any;

      await expect(
        computeCustomerId(
          prisma,
          'tenant-1',
          asFake<RegisterIntakeDto>({ customerId: 'c-missing' }),
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it.each([{ firstName: '   ', lastName: '  ' }, {}])(
      'rejects a missing or whitespace-only name %j with CUSTOMER_NAME_REQUIRED and creates no customer (AUT-2229)',
      async (names) => {
        const prisma = {
          site: {
            findFirst: jest
              .fn()
              .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
          },
          customer: {
            findFirst: jest.fn().mockResolvedValue(null),
            findMany: jest.fn().mockResolvedValue([]),
            create: jest.fn(),
          },
        } as any;

        await expect(
          computeCustomerId(
            prisma,
            'tenant-1',
            asFake<RegisterIntakeDto>({ ...names, createNewCustomer: true }),
          ),
        ).rejects.toMatchObject({
          response: { code: 'CUSTOMER_NAME_REQUIRED' },
        });
        expect(prisma.customer.create).not.toHaveBeenCalled();
      },
    );

    it('creates the customer with trimmed names when one name is present (AUT-2229)', async () => {
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
          create: jest.fn().mockResolvedValue({ id: 'c-new' }),
        },
      } as any;

      const id = await computeCustomerId(
        prisma,
        'tenant-1',
        asFake<RegisterIntakeDto>({
          firstName: '  ',
          lastName: ' Muster ',
          createNewCustomer: true,
        }),
      );
      expect(id).toBe('c-new');
      expect(prisma.customer.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          first_name: '',
          last_name: 'Muster',
        }),
      });
    });

    const emailOwner = {
      id: 'c-email',
      first_name: 'Max',
      last_name: 'Mustermann',
      phone: '+43 664 1234567',
    };

    it('returns existing customer id when email and name match', async () => {
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: { findMany: jest.fn().mockResolvedValue([emailOwner]) },
      } as any;

      const id = await computeCustomerId(
        prisma,
        'tenant-1',
        asFake<RegisterIntakeDto>({
          email: 'max@example.at',
          firstName: ' max ',
          lastName: 'MUSTERMANN',
        }),
      );
      expect(id).toBe('c-email');
      expect(prisma.customer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            email: { equals: 'max@example.at', mode: 'insensitive' },
          },
        }),
      );
    });

    it('409 with candidate when the email belongs to another name', async () => {
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          findMany: jest.fn().mockResolvedValue([emailOwner]),
          create: jest.fn(),
        },
      } as any;

      const error = await computeCustomerId(
        prisma,
        'tenant-1',
        asFake<RegisterIntakeDto>({
          email: 'max@example.at',
          firstName: 'Susanne',
          lastName: 'Andere',
          phone: '0699 1111111',
        }),
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH',
        candidateCustomerId: 'c-email',
        candidateName: 'Max Mustermann',
        candidatePhone: '+43 664 1234567',
        candidateEmailMatch: true,
      });
      expect(prisma.customer.create).not.toHaveBeenCalled();
    });

    it('createNewCustomer keeps the shared email (AUT-4311)', async () => {
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
          create: jest.fn().mockResolvedValue({ id: 'c-new' }),
        },
      } as any;

      const id = await computeCustomerId(
        prisma,
        'tenant-1',
        asFake<RegisterIntakeDto>({
          email: 'max@example.at',
          firstName: 'Susanne',
          lastName: 'Andere',
          phone: '0699 1111111',
          createNewCustomer: true,
        }),
      );
      expect(id).toBe('c-new');
      const data = prisma.customer.create.mock.calls[0][0].data;
      expect(data.email).toBe('max@example.at');
      expect(data.first_name).toBe('Susanne');
      expect(data.phone).toBe('0699 1111111');
    });

    it('createNewCustomer keeps a free email', async () => {
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
          create: jest.fn().mockResolvedValue({ id: 'c-new' }),
        },
      } as any;

      await computeCustomerId(
        prisma,
        'tenant-1',
        asFake<RegisterIntakeDto>({
          email: 'free@example.at',
          firstName: 'Susanne',
          lastName: 'Andere',
          createNewCustomer: true,
        }),
      );
      expect(prisma.customer.create.mock.calls[0][0].data.email).toBe(
        'free@example.at',
      );
    });

    const family = [
      emailOwner,
      { ...emailOwner, id: 'c-erika', first_name: 'Erika' },
    ];
    const sharedPrisma = () =>
      ({
        customer: { findMany: jest.fn().mockResolvedValue(family) },
      }) as any;

    it('AUT-4311: takes the one holder of a shared address with the same name', async () => {
      const id = await computeCustomerId(
        sharedPrisma(),
        'tenant-1',
        asFake<RegisterIntakeDto>({
          email: 'max@example.at',
          firstName: 'Erika',
          lastName: 'Mustermann',
        }),
      );
      expect(id).toBe('c-erika');
    });

    it('AUT-4311: asks when no holder of a shared address has the name', async () => {
      await expect(
        computeCustomerId(
          sharedPrisma(),
          'tenant-1',
          asFake<RegisterIntakeDto>({
            email: 'max@example.at',
            firstName: 'Susanne',
            lastName: 'Andere',
          }),
        ),
      ).rejects.toMatchObject({
        response: { code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH' },
      });
    });

    const phoneOwner = {
      id: 'c-phone',
      first_name: 'Max',
      last_name: 'Mustermann',
      phone: '+43 664 1234567',
    };

    it('409 with candidate when the phone matches in another spelling (AUT-1945)', async () => {
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest
            .fn()
            .mockResolvedValueOnce([])
            .mockResolvedValue([phoneOwner]),
          create: jest.fn(),
        },
      } as any;

      const error = await computeCustomerId(
        prisma,
        'tenant-1',
        asFake<RegisterIntakeDto>({
          email: 'max.m@example.at',
          firstName: 'Max',
          lastName: 'Mustermann',
          phone: '0664 1234567',
        }),
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH',
        candidateCustomerId: 'c-phone',
        candidateName: 'Max Mustermann',
        candidatePhone: '+43 664 1234567',
      });
      expect((error as ConflictException).getResponse()).not.toHaveProperty(
        'candidateEmailMatch',
      );
      expect(prisma.customer.findMany.mock.calls[1][0].where).toMatchObject({
        tenant_id: 'tenant-1',
      });
      expect(prisma.customer.create).not.toHaveBeenCalled();
    });

    it('409 names the further number that matched (AUT-4905)', async () => {
      const create = jest.fn();
      const findMany = jest.fn().mockResolvedValue([
        {
          ...phoneOwner,
          further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }],
        },
      ]);
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: { findMany, create },
      } as any;

      await expect(
        computeCustomerId(
          prisma,
          'tenant-1',
          asFake<RegisterIntakeDto>({
            firstName: 'Anna',
            lastName: 'Neu',
            phone: '+43 316 555123',
          }),
        ),
      ).rejects.toMatchObject({
        response: {
          candidateCustomerId: 'c-phone',
          candidatePhone: '0316 555123',
        },
      });
      expect(create).not.toHaveBeenCalled();
    });

    it('409 with candidate when only the name matches (AUT-1945)', async () => {
      const nameOwner = { ...phoneOwner, id: 'c-name', phone: '0699 9999999' };
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([nameOwner]),
          create: jest.fn(),
        },
      } as any;

      const error = await computeCustomerId(
        prisma,
        'tenant-1',
        asFake<RegisterIntakeDto>({
          firstName: 'max',
          lastName: 'MUSTERMANN',
        }),
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        candidateCustomerId: 'c-name',
      });
      expect(prisma.customer.findMany.mock.calls[0][0].where).toMatchObject({
        tenant_id: 'tenant-1',
      });
    });

    it('ignores a phone candidate whose number only shares the tail', async () => {
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest
            .fn()
            .mockResolvedValue([
              { ...phoneOwner, phone: '+43 664 9991234567' },
            ]),
          create: jest.fn().mockResolvedValue({ id: 'c-new' }),
        },
      } as any;

      const id = await computeCustomerId(
        prisma,
        'tenant-1',
        asFake<RegisterIntakeDto>({
          firstName: 'Anna',
          lastName: 'Neu',
          phone: '0664 1234567',
        }),
      );
      expect(id).toBe('c-new');
    });

    it('createNewCustomer skips the phone and name probe (AUT-1945)', async () => {
      const prisma = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([phoneOwner]),
          create: jest.fn().mockResolvedValue({ id: 'c-new' }),
        },
      } as any;

      const id = await computeCustomerId(
        prisma,
        'tenant-1',
        asFake<RegisterIntakeDto>({
          firstName: 'Max',
          lastName: 'Mustermann',
          phone: '+43 664 1234567',
          createNewCustomer: true,
        }),
      );
      expect(id).toBe('c-new');
      expect(prisma.customer.findMany).not.toHaveBeenCalled();
    });

    it.each(['AT', 'DE'])(
      'creates private customer in the company country %s when not found',
      async (country) => {
        const prisma = {
          site: {
            findFirst: jest
              .fn()
              .mockResolvedValue({ legal_entity: { country_iso: country } }),
          },
          customer: {
            findFirst: jest.fn().mockResolvedValue(null),
            findMany: jest.fn().mockResolvedValue([]),
            create: jest.fn().mockResolvedValue({ id: 'c-new' }),
          },
        } as any;

        const id = await computeCustomerId(
          prisma,
          'tenant-1',
          asFake<RegisterIntakeDto>({
            firstName: 'Jane',
            lastName: 'Doe',
            email: 'jane@example.com',
          }),
        );
        expect(id).toBe('c-new');
        expect(prisma.customer.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            first_name: 'Jane',
            last_name: 'Doe',
            type: 'PRIVATE',
            address_country: country,
          }),
        });
      },
    );
  });

  describe('executeBasicOrderUpdate', () => {
    it('updates reported_issue and notes', async () => {
      const prisma = {
        workshopOrder: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirstOrThrow: jest
            .fn()
            .mockResolvedValue({ id: 'wo-1', reported_issue: 'Fixed' }),
        },
      } as any;

      const result = await executeBasicOrderUpdate({
        prisma,
        tenantId: 'tenant-1',
        siteId: 'site-1',
        id: 'wo-1',
        dto: { reportedIssue: 'Fixed', notes: 'Done' },
      });
      expect(result.id).toBe('wo-1');
    });

    it('throws NotFoundException when order not found', async () => {
      const prisma = {
        workshopOrder: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      } as any;

      await expect(
        executeBasicOrderUpdate({
          prisma,
          tenantId: 'tenant-1',
          siteId: 'site-1',
          id: 'wo-missing',
          dto: {},
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('updateExistingIntakeVehicle and createNewIntakeVehicle', () => {
    // What setOwnerInTx reads and writes besides the vehicle row: the tenant's customer and the OWNER timeline.
    const ownerSyncMocks = () => ({
      brand: { findFirst: jest.fn().mockResolvedValue(null) },
      vehicleMakeAlias: { findFirst: jest.fn().mockResolvedValue(null) },
      customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c-1' }) },
      customFieldDefinition: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleParty: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest
          .fn()
          .mockImplementation(({ data }) => ({ id: 'p-new', ...data })),
      },
    });

    it('updates the plate and moves the owner through the party writer', async () => {
      const tx = {
        ...ownerSyncMocks(),
        vehicle: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirst: jest.fn().mockResolvedValue({
            id: 'v-1',
            plate: 'NEW-PLATE',
            customer_id: 'c-1',
            customer: { id: 'c-1' },
          }),
        },
      } as any;

      const result = await updateExistingIntakeVehicle({
        tx,
        tenantId: 'tenant-1',
        existingVehicle: {
          id: 'v-1',
          plate: 'OLD-PLATE',
          identity_resolution_generation: null,
          identity_resolution_token: null,
        },
        dto: asFake<RegisterIntakeDto>({ plate: 'NEW-PLATE' }),
        customerId: 'c-1',
        vin: 'WVWZZZ1KZAW000123',
      });

      expect(tx.vehicle.updateMany.mock.calls[0][0].data).not.toHaveProperty(
        'customer_id',
      );
      expect(tx.vehicleParty.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          vehicle_id: 'v-1',
          customer_id: 'c-1',
          role: 'OWNER',
        }),
      });
      expect(tx.vehicle.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'v-1', tenant_id: 'tenant-1' },
        data: { customer_id: 'c-1' },
      });
      expect(result.id).toBe('v-1');
    });

    it('throws ConflictException if concurrent update happened', async () => {
      const tx = {
        vehicle: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      } as any;

      await expect(
        updateExistingIntakeVehicle({
          tx,
          tenantId: 'tenant-1',
          existingVehicle: {
            id: 'v-1',
            plate: 'OLD-PLATE',
            identity_resolution_generation: null,
            identity_resolution_token: null,
          },
          dto: asFake<RegisterIntakeDto>({ plate: 'NEW-PLATE' }),
          customerId: 'c-1',
          vin: 'WVWZZZ1KZAW000123',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('creates new vehicle with stripped identity state', async () => {
      const tx = {
        ...ownerSyncMocks(),
        vehicle: {
          create: jest.fn().mockResolvedValue({ id: 'v-new' }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirst: jest.fn().mockResolvedValue({
            id: 'v-new',
            plate: 'ABC-123',
            customer: { id: 'c-1' },
          }),
        },
      } as any;

      const result = await createNewIntakeVehicle({
        tx,
        tenantId: 'tenant-1',
        dto: asFake<RegisterIntakeDto>({
          plate: 'ABC-123',
          make: 'Audi',
          model: 'A4',
          year: 2020,
        }),
        customerId: 'c-1',
        vin: 'WVWZZZ1KZAW000999',
      });

      expect(result.id).toBe('v-new');
      expect(tx.vehicle.create.mock.calls[0][0].data).not.toHaveProperty(
        'customer_id',
      );
      expect(tx.vehicleParty.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          vehicle_id: 'v-new',
          customer_id: 'c-1',
          role: 'OWNER',
        }),
      });
    });

    it('stores an unknown year as 0 instead of inventing one (AUT-2836)', async () => {
      const tx = {
        ...ownerSyncMocks(),
        vehicle: {
          create: jest.fn().mockResolvedValue({ id: 'v-new' }),
          findFirst: jest.fn().mockResolvedValue({
            id: 'v-new',
            customer: { id: 'c-1' },
          }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      } as any;

      await createNewIntakeVehicle({
        tx,
        tenantId: 'tenant-1',
        dto: asFake<RegisterIntakeDto>({
          plate: 'ABC-123',
          make: 'Audi',
          model: 'A4',
        }),
        customerId: 'c-1',
        vin: null,
      });

      expect(tx.vehicle.create.mock.calls[0][0].data).toMatchObject({
        year: 0,
      });
    });

    it('resolves existing vehicle when found', async () => {
      const tx = {
        ...ownerSyncMocks(),
        vehicle: {
          findFirst: jest
            .fn()
            .mockResolvedValueOnce({
              id: 'v-exist',
              plate: 'OLD',
              identity_resolution_generation: null,
              identity_resolution_token: null,
            })
            .mockResolvedValueOnce({ customer_id: null })
            // The party writer reads the stored main contact before it writes.
            .mockResolvedValueOnce({ customer_id: null })
            .mockResolvedValueOnce({
              id: 'v-exist',
              plate: 'NEW',
              customer: { id: 'c-1' },
            }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      } as any;

      const result = await resolveIntakeVehicle(
        tx,
        'tenant-1',
        asFake<RegisterIntakeDto>({ plate: 'NEW', vin: 'WVWZZZ1KZAW000123' }),
        'c-1',
      );
      expect(result.id).toBe('v-exist');
    });

    it('executes register intake workflow', async () => {
      const tx = {
        ...ownerSyncMocks(),
        $executeRaw: jest.fn().mockResolvedValue(1),
        vehicle: {
          create: jest.fn().mockResolvedValue({ id: 'v-registered' }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirst: jest
            .fn()
            .mockResolvedValueOnce(null) // free check
            .mockResolvedValue({ id: 'v-registered' }),
        },
      };
      const prisma = {
        $transaction: jest.fn().mockImplementation((cb) => cb(tx)),
      } as any;

      const result = await executeRegisterIntake(
        prisma,
        'tenant-1',
        asFake<RegisterIntakeDto>({ customerId: 'c-1', plate: 'NEW-123' }),
      );
      expect(result.id).toBe('v-registered');
    });

    describe('with an existing VIN', () => {
      const golf = {
        id: 'v-golf',
        plate: 'W-12345AB',
        make: 'VW',
        model: 'Golf VII',
        customer_id: 'c-max',
        customer: {
          id: 'c-max',
          company_name: null,
          first_name: 'Max',
          last_name: 'Mustermann',
        },
      };
      const intake = (extra: Partial<RegisterIntakeDto> = {}) =>
        asFake<RegisterIntakeDto>({
          vin: 'VWZZZ123456789012',
          plate: 'W-NEU1',
          make: 'Fiat',
          model: 'Panda',
          year: 2026,
          firstName: 'Fritz',
          lastName: 'Fremd',
          ...extra,
        });
      // Legacy vehicle: contact c-max, no vehicle_parties rows.
      const build = (existing: unknown) => {
        const tx = {
          site: {
            findFirst: jest
              .fn()
              .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
          },
          customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c-new' }) },
          customFieldDefinition: {
            findMany: jest.fn().mockResolvedValue([]),
          },
          vehicle: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            findFirst: jest
              .fn()
              .mockResolvedValueOnce({
                id: 'v-golf',
                plate: 'W-12345AB',
                identity_resolution_generation: null,
                identity_resolution_token: null,
              })
              .mockResolvedValueOnce({ customer_id: 'c-max' })
              // The party writer reads the stored main contact before it writes.
              .mockResolvedValueOnce({ customer_id: 'c-max' })
              .mockResolvedValue({ id: 'v-golf', plate: 'W-NEU1' }),
          },
          vehicleParty: {
            findMany: jest.fn().mockResolvedValue([]),
            create: jest
              .fn()
              .mockImplementation(({ data }) => ({ id: 'p', ...data })),
          },
        };
        const prisma = {
          site: {
            findFirst: jest
              .fn()
              .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
          },
          customer: {
            findFirst: jest.fn().mockResolvedValue({ id: 'c-same' }),
            findMany: jest.fn().mockResolvedValue([]),
            create: jest.fn().mockResolvedValue({ id: 'c-new' }),
          },
          vehicle: { findFirst: jest.fn().mockResolvedValue(existing) },
          $transaction: jest.fn().mockImplementation((cb) =>
            cb({
              ...tx,
              $executeRaw: jest.fn().mockResolvedValue(1),
              customer: {
                ...prisma.customer,
                findFirst: tx.customer.findFirst,
              },
              vehicle: {
                ...tx.vehicle,
                // The free check reads the owner; every later read is the write path.
                findFirst: (args: { select?: { customer?: unknown } }) =>
                  args.select?.customer
                    ? prisma.vehicle.findFirst(args)
                    : tx.vehicle.findFirst(args),
              },
            }),
          ),
        } as any;
        return { prisma, tx };
      };

      it('treats a VIN with spaces and lower case as the existing VIN (409)', async () => {
        const { prisma } = build(golf);
        const error = await executeRegisterIntake(
          prisma,
          'tenant-1',
          intake({ vin: 'vwzzz 1234 5678 9012' }),
        ).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).getResponse()).toMatchObject({
          code: 'VEHICLE_ALREADY_EXISTS',
          vehicleId: 'v-golf',
          ownerName: 'Max Mustermann',
        });
        expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { tenant_id: 'tenant-1', vin: 'VWZZZ123456789012' },
          }),
        );
      });

      it('lets a short VIN pass for a vehicle built before 1981 (AUT-3647)', async () => {
        const { prisma } = build(golf);
        const error = await executeRegisterIntake(
          prisma,
          'tenant-1',
          intake({ vin: '8113456', year: 1968 }),
        ).catch((e: unknown) => e);

        // Past the VIN check: the intake reaches the existing-vehicle lookup.
        expect((error as ConflictException).getResponse()).toMatchObject({
          code: 'VEHICLE_ALREADY_EXISTS',
        });
        expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { tenant_id: 'tenant-1', vin: '8113456' },
          }),
        );
      });

      it.each(['VWZZZ1234567890', 'VWZZZ1234567890I1'])(
        'rejects the invalid VIN %s with VEHICLE_VIN_INVALID and writes nothing',
        async (vin) => {
          const { prisma } = build(null);
          const error = await executeRegisterIntake(
            prisma,
            'tenant-1',
            intake({ vin }),
          ).catch((e: unknown) => e);
          expect(error).toBeInstanceOf(BadRequestException);
          expect((error as BadRequestException).getResponse()).toMatchObject({
            code: 'VEHICLE_VIN_INVALID',
            field: 'vin',
          });
          expect(prisma.$transaction).not.toHaveBeenCalled();
        },
      );

      it.each([
        [
          false,
          'answers 409 with vehicle and owner, tenant-scoped, and writes nothing',
        ],
        [true, 'hands the vehicle over and records the former owner'],
      ])('confirmOwnerChange=%s %s', async (confirmed) => {
        const { prisma, tx } = build(golf);
        const run = executeRegisterIntake(
          prisma,
          'tenant-1',
          intake({ confirmOwnerChange: confirmed }),
        );

        if (!confirmed) {
          const error = await run.catch((e: unknown) => e);
          expect(error).toBeInstanceOf(ConflictException);
          expect((error as ConflictException).getResponse()).toMatchObject({
            code: 'VEHICLE_ALREADY_EXISTS',
            vehicleId: 'v-golf',
            plate: 'W-12345AB',
            make: 'VW',
            model: 'Golf VII',
            ownerName: 'Max Mustermann',
            ownerCustomerId: 'c-max',
          });
          expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({
              where: { tenant_id: 'tenant-1', vin: 'VWZZZ123456789012' },
            }),
          );
          expect(prisma.customer.create).not.toHaveBeenCalled();
          expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
          return;
        }
        await run;
        expect(prisma.customer.create).toHaveBeenCalledTimes(1);
        expect(tx.vehicleParty.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            customer_id: 'c-max',
            role: 'OWNER',
            valid_to: expect.any(Date),
          }),
        });
        expect(tx.vehicleParty.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            customer_id: 'c-new',
            role: 'OWNER',
            valid_to: null,
          }),
        });
      });

      it('AUT-4016: locks plate then VIN per tenant before it looks for the vehicle', async () => {
        const executeRaw = jest.fn().mockResolvedValue(1);
        const findFirst = jest.fn().mockResolvedValue(golf);
        const prisma = {
          $transaction: jest
            .fn()
            .mockImplementation((cb) =>
              cb({ $executeRaw: executeRaw, vehicle: { findFirst } }),
            ),
        } as any;

        await expect(
          executeRegisterIntake(
            prisma,
            'tenant-1',
            intake({ plate: 'w neu 1' }),
          ),
        ).rejects.toBeInstanceOf(ConflictException);

        expect(executeRaw.mock.calls.map((call) => call[1])).toEqual([
          'workshop_register:tenant-1:plate:WNEU1',
          'workshop_register:tenant-1:vin:VWZZZ123456789012',
        ]);
        expect(executeRaw.mock.invocationCallOrder[1]).toBeLessThan(
          findFirst.mock.invocationCallOrder[0],
        );
      });

      it('needs no confirmation when owner and plate stay the same', async () => {
        const { prisma, tx } = build(golf);
        prisma.customer.findFirst.mockResolvedValue({ id: 'c-max' });
        tx.customer.findFirst.mockResolvedValue({ id: 'c-max' });
        tx.vehicle.findFirst
          .mockReset()
          .mockResolvedValueOnce({
            id: 'v-golf',
            plate: 'W-12345AB',
            identity_resolution_generation: null,
            identity_resolution_token: null,
          })
          .mockResolvedValue({ id: 'v-golf', plate: 'W-12345AB' });
        tx.vehicleParty.findMany.mockResolvedValue([
          {
            id: 'p-owner',
            role: 'OWNER',
            customer_id: 'c-max',
            valid_from: null,
            valid_to: null,
          },
        ]);

        const result = await executeRegisterIntake(
          prisma,
          'tenant-1',
          intake({ customerId: 'c-max', plate: 'w 12345 ab' }),
        );

        expect(result.id).toBe('v-golf');
        expect(prisma.customer.create).not.toHaveBeenCalled();
      });
    });
  });

  describe('executeFindAllWorkshopOrders and executeFindOneWorkshopOrder', () => {
    it('executes findAll with pagination and normalization', async () => {
      const prisma = {
        workshopOrder: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              { id: 'wo-1', order_number: 'WO-1', tasks: [] },
            ]),
          count: jest.fn().mockResolvedValue(1),
        },
      } as any;

      const result = await executeFindAllWorkshopOrders(
        prisma,
        'tenant-1',
        'site-1',
        { page: 1, pageSize: 10 },
      );

      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
    });

    it('keeps the board later-day lookup inside tenant and site (AUT-3743)', async () => {
      const findMany = jest.fn().mockResolvedValue([]);
      const count = jest.fn().mockResolvedValue(0);

      await executeFindAllWorkshopOrders(
        { workshopOrder: { findMany, count } } as any,
        'tenant-1',
        'site-1',
        {
          search: 'W-10111T',
          statuses: 'SCHEDULED',
          scheduledFrom: new Date().toISOString(),
        },
      );

      const scope = expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: 'site-1',
        }),
      });
      expect(findMany).toHaveBeenCalledWith(scope);
      expect(count).toHaveBeenCalledWith(scope);
    });

    it('executes findOne returning normalized order', async () => {
      const prisma = {
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'wo-1',
            order_number: 'WO-1',
            tasks: [],
          }),
        },
      } as any;

      const result = await executeFindOneWorkshopOrder(
        prisma,
        'tenant-1',
        'site-1',
        'wo-1',
      );

      expect(result.id).toBe('wo-1');
    });

    it('findOne scopes line reservations by tenant and exposes pickedQty (staged + consumed)', async () => {
      const findFirst = jest.fn().mockResolvedValue({
        id: 'wo-1',
        order_number: 'WO-1',
        tasks: [
          {
            id: 't-1',
            status: 'NOT_STARTED',
            line_items: [
              {
                id: 'l-1',
                type: 'PART',
                quantity: 3,
                unit_price: 1,
                parts_reservations: [
                  { quantity_staged: 1, quantity_consumed: 1 },
                  { quantity_staged: 0.5, quantity_consumed: 0 },
                ],
              },
              // 4 of 6 issued, the rest released (AUT-4827).
              {
                id: 'l-3',
                type: 'PART',
                quantity: 4,
                unit_price: 1,
                part_execution_status: 'CONSUMED',
                parts_reservations: [
                  {
                    workshop_task_line_item_id: 'l-3',
                    status: 'CANCELLED',
                    quantity: 6,
                    quantity_staged: 1,
                    quantity_consumed: 4,
                    quantity_returned: 0,
                    quantity_received: 4,
                    purchase_order_item_id: 'poi-1',
                    detached_at: null,
                  },
                ],
              },
              {
                id: 'l-2',
                type: 'PART',
                quantity: 2,
                unit_price: 1,
                parts_reservations: [],
              },
            ],
          },
        ],
      });
      const prisma = { workshopOrder: { findFirst } } as any;

      const result = await executeFindOneWorkshopOrder(
        prisma,
        'tenant-1',
        'site-1',
        'wo-1',
      );

      const lines = result.tasks[0].lineItems;
      expect(lines[0].pickedQty).toBe(2.5);
      expect(lines[1]).toMatchObject({
        pickedQty: 4,
        consumedQty: 4,
        stagedQty: 0,
        blocksCompletion: false,
      });
      expect(lines[1]).not.toHaveProperty('onOrderQty');
      expect(lines[2].pickedQty).toBe(0);
      expect(
        findFirst.mock.calls[0][0].include.tasks.include.line_items.include
          .parts_reservations.where,
      ).toEqual({
        tenant_id: 'tenant-1',
        OR: [
          { status: { not: 'CANCELLED' } },
          { quantity_consumed: { gt: 0 } },
        ],
      });
    });

    it('findOne exposes the catalog EAN of a line for scanner matching', async () => {
      const findFirst = jest.fn().mockResolvedValue({
        id: 'wo-1',
        order_number: 'WO-1',
        tasks: [
          {
            id: 't-1',
            status: 'NOT_STARTED',
            line_items: [
              {
                id: 'l-1',
                type: 'PART',
                quantity: 1,
                unit_price: 1,
                catalog_item: {
                  ean: '4006381333931',
                  oem_normalized: ['06J115403Q'],
                },
                parts_reservations: [],
              },
              {
                id: 'l-2',
                type: 'PART',
                quantity: 1,
                unit_price: 1,
                catalog_item: null,
                parts_reservations: [],
              },
            ],
          },
        ],
      });

      const result = await executeFindOneWorkshopOrder(
        { workshopOrder: { findFirst } } as any,
        'tenant-1',
        'site-1',
        'wo-1',
      );

      const lines = result.tasks[0].lineItems;
      expect(lines[0].ean).toBe('4006381333931');
      expect(lines[0].oemCodes).toEqual(['06J115403Q']);
      expect(lines[1]).not.toHaveProperty('ean');
      expect(lines[1]).not.toHaveProperty('oemCodes');
      expect(
        findFirst.mock.calls[0][0].include.tasks.include.line_items.include
          .catalog_item,
      ).toEqual({
        select: {
          ean: true,
          oem_normalized: true,
          unit: true,
          cost_price: true,
          is_starter_battery: true,
        },
      });
    });

    it('findOne carries the mechanic name and the KVA-Stand for the peek (AUT-2035)', async () => {
      const findFirst = jest.fn().mockResolvedValue({
        id: 'wo-1',
        order_number: 'WO-1',
        tasks: [],
        mechanic: { name: 'Max Mechaniker' },
        estimates: [],
      });

      const result = await executeFindOneWorkshopOrder(
        { workshopOrder: { findFirst } } as any,
        'tenant-1',
        'site-1',
        'wo-1',
      );

      expect(result.mechanic_name).toBe('Max Mechaniker');
      expect(result.estimateState).toBeNull();
      expect(findFirst.mock.calls[0][0].include.mechanic).toEqual({
        select: { name: true },
      });
      expect(findFirst.mock.calls[0][0].include.estimates).toEqual(
        ORDER_ESTIMATE_STATE_INCLUDE.estimates,
      );
    });

    it('throws NotFoundException when order not found in findOne', async () => {
      const prisma = {
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      } as any;

      await expect(
        executeFindOneWorkshopOrder(prisma, 'tenant-1', 'site-1', 'wo-missing'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('executeSearchWorkshop', () => {
    const buildPrisma = (orders: unknown[], finished: unknown[] = []) =>
      ({
        vehicle: {
          findMany: jest.fn().mockResolvedValue([{ id: 'v-1' }, { id: 'v-2' }]),
          count: jest.fn().mockResolvedValue(2),
        },
        customer: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: 'c-1', vehicles: [{ id: 'v-1' }] }]),
          count: jest.fn().mockResolvedValue(1),
        },
        inspectionExchangeImport: { findMany: jest.fn().mockResolvedValue([]) },
        externalInspectionResult: { findMany: jest.fn().mockResolvedValue([]) },
        workshopOrder: {
          findMany: jest.fn(({ where }: any) =>
            Promise.resolve(
              where.status.in.includes(WorkshopOrderStatus.COMPLETED)
                ? finished
                : orders,
            ),
          ),
        },
      }) as any;

    it('names the §57a due month of each hit, from tenant records only (AUT-3922)', async () => {
      const prisma = buildPrisma([]);
      prisma.vehicle.findMany.mockResolvedValue([
        {
          id: 'v-1',
          inspection_records: [
            {
              inspected_on: new Date('2019-06-10T00:00:00.000Z'),
              plaketten_valid_until_year: 2020,
              plaketten_valid_until_month: 6,
            },
          ],
        },
        { id: 'v-2', inspection_records: [] },
      ]);

      const result = await executeSearchWorkshop(prisma, 't1', 's', 'x');

      expect(result.data.vehicles[0].pickerl_due).toMatchObject({
        due_month: '2020-06',
        status: 'OVERDUE',
      });
      expect(result.data.vehicles[1].pickerl_due).toMatchObject({
        due_month: null,
        status: 'UNKNOWN',
      });
      expect(result.data.vehicles[0]).not.toHaveProperty('inspection_records');
      expect(prisma.vehicle.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            inspection_records: expect.objectContaining({
              where: { tenant_id: 't1' },
            }),
          }),
        }),
      );
    });

    it('searches vehicles and customers and returns paginated result', async () => {
      const prisma = buildPrisma([]);

      const result = await executeSearchWorkshop(
        prisma,
        'tenant-1',
        'site-1',
        'test',
      );
      expect(result.data.vehicles).toHaveLength(2);
      expect(result.data.customers).toHaveLength(1);
      expect(result.meta.total).toBe(3);
      expect(result.data.vehicles[0].active_order).toBeNull();
    });

    it.each(['Muster', '0664 1234567', '+43 664 1234567'])(
      'returns a customer found by "%s" with the cars (AUT-4824)',
      async (query) => {
        const prisma = buildPrisma([]);
        prisma.vehicle.findMany.mockResolvedValue([]);

        const result = await executeSearchWorkshop(
          prisma,
          'tenant-1',
          'site-1',
          query,
        );

        expect(prisma.customer.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: buildWorkshopCustomerSearchWhere('tenant-1', query),
            include: { vehicles: { where: { decommissioned_at: null } } },
          }),
        );
        expect(result.data.vehicles).toEqual([]);
        expect(result.data.customers).toMatchObject([
          { id: 'c-1', vehicles: [{ id: 'v-1' }] },
        ]);
      },
    );

    it('attaches the live order per vehicle, scoped to tenant and site', async () => {
      const now = Date.now();
      const day = 86_400_000;
      const prisma = buildPrisma([
        {
          id: 'wo-far',
          order_number: 'WO-1',
          status: WorkshopOrderStatus.SCHEDULED,
          vehicle_id: 'v-1',
          scheduled_start_at: new Date(now + 30 * day),
          updatedAt: new Date(now),
        },
        {
          id: 'wo-near',
          order_number: 'WO-2',
          status: WorkshopOrderStatus.SCHEDULED,
          vehicle_id: 'v-1',
          scheduled_start_at: new Date(now + day),
          updatedAt: new Date(now),
        },
        {
          id: 'wo-intake',
          order_number: 'WO-9',
          status: WorkshopOrderStatus.INTAKE,
          vehicle_id: 'v-2',
          scheduled_start_at: null,
          updatedAt: new Date(now),
        },
      ]);

      const result = await executeSearchWorkshop(
        prisma,
        'tenant-1',
        'site-1',
        'test',
      );

      expect(prisma.workshopOrder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            site_id: 'site-1',
            vehicle_id: { in: ['v-1', 'v-2'] },
            status: { in: LIVE_ORDER_STATUSES },
          },
        }),
      );
      expect(result.data.vehicles[0].active_order).toMatchObject({
        id: 'wo-near',
        order_number: 'WO-2',
      });
      expect(result.data.vehicles[1].active_order).toMatchObject({
        id: 'wo-intake',
        status: WorkshopOrderStatus.INTAKE,
      });
      expect(result.data.customers[0].vehicles?.[0].active_order).toMatchObject(
        { id: 'wo-near' },
      );
    });

    it('attaches the newest finished order as last visit, null without one', async () => {
      const newest = new Date('2026-05-02T08:00:00Z');
      const prisma = buildPrisma(
        [],
        [
          { vehicle_id: 'v-1', updatedAt: newest, odometer: 120500 },
          {
            vehicle_id: 'v-1',
            updatedAt: new Date('2025-01-01'),
            odometer: 90000,
          },
        ],
      );
      const result = await executeSearchWorkshop(prisma, 't1', 's', 'x');

      expect(prisma.workshopOrder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 't1',
            site_id: 's',
            vehicle_id: { in: ['v-1', 'v-2'] },
            status: {
              in: [WorkshopOrderStatus.COMPLETED, WorkshopOrderStatus.INVOICED],
            },
          },
          orderBy: { updatedAt: 'desc' },
        }),
      );
      expect(result.data.vehicles[0].last_visit).toEqual({
        date: newest,
        odometer: 120500,
      });
      expect(result.data.vehicles[1].last_visit).toBeNull();
      expect(result.data.customers[0].vehicles?.[0].last_visit).toEqual({
        date: newest,
        odometer: 120500,
      });
    });

    it('prefers a started order over a scheduled one', async () => {
      const prisma = buildPrisma([
        {
          id: 'wo-sched',
          order_number: 'WO-1',
          status: WorkshopOrderStatus.SCHEDULED,
          vehicle_id: 'v-1',
          scheduled_start_at: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'wo-run',
          order_number: 'WO-3',
          status: WorkshopOrderStatus.IN_PROGRESS,
          vehicle_id: 'v-1',
          scheduled_start_at: null,
          updatedAt: new Date(),
        },
      ]);
      const result = await executeSearchWorkshop(prisma, 't', 's', 'x');
      expect(result.data.vehicles[0].active_order?.id).toBe('wo-run');
    });

    it('skips the order lookup when nothing matched', async () => {
      const prisma = buildPrisma([]);
      prisma.vehicle.findMany.mockResolvedValue([]);
      prisma.customer.findMany.mockResolvedValue([]);
      await executeSearchWorkshop(prisma, 't', 's', 'x');
      expect(prisma.workshopOrder.findMany).not.toHaveBeenCalled();
    });
  });
});
