import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import {
  Prisma,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import { signCatalogHitPayload } from '../catalog/catalog-hit-payload.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { SiteContextService as LaborSiteContextService } from '../site/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WorkshopCatalogLineService } from '../workshop/workshop-catalog-line.service.js';
import { WorkshopPositionPlanService } from '../workshop/workshop-position-plan.service.js';
import { LaborService } from './labor.service.js';

const TENANT_ID = '00000000-0000-0000-0000-000000000001';
const ORDER_ID = '00000000-0000-0000-0000-000000000002';
const TASK_ID = '00000000-0000-0000-0000-000000000003';
const VEHICLE_ID = '00000000-0000-0000-0000-000000000004';
const CATEGORY_ID = '00000000-0000-0000-0000-000000000005';
const OPERATION_ID = '00000000-0000-0000-0000-000000000006';
const HOURLY_RATE = 95;

/** AUT-1917: one AW value gives the same hours and price on internal and catalog labor lines. */
describe('labor AW parity (AUT-1917)', () => {
  const mockPrisma = {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    workshopTask: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
    },
    invoice: { findMany: () => Promise.resolve([]) },
    workshopTaskLineItem: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    workshopOrder: { updateMany: vi.fn(), findFirst: vi.fn() },
    catalogProviderSettings: { findFirst: vi.fn() },
    catalogOemConcernMake: { findFirst: vi.fn() },
    vehicle: { findFirst: vi.fn() },
    customer: { findFirst: vi.fn() },
    laborCategory: { findFirst: vi.fn() },
    laborOperation: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    laborFitment: { findMany: vi.fn() },
    workshopCommandPreset: { findMany: vi.fn() },
    catalogItem: { findMany: vi.fn() },
    brand: { findMany: vi.fn() },
    vehicleMakeAlias: { findMany: vi.fn() },
  };
  let catalog: WorkshopCatalogLineService;
  let labor: LaborService;

  beforeEach(async () => {
    vi.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        WorkshopCatalogLineService,
        LaborService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: TenantContextService,
          useValue: {
            getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
            getAuthenticatedUser: vi.fn().mockReturnValue({
              role: 'ADMIN',
              tenantId: TENANT_ID,
              userId: 'user-1',
            }),
          },
        },
        {
          provide: SiteContextService,
          useValue: { getSiteId: vi.fn().mockResolvedValue('site-1') },
        },
        {
          provide: LaborSiteContextService,
          useValue: { getSiteId: vi.fn().mockResolvedValue('site-1') },
        },
        { provide: AtpService, useValue: {} },
      ],
    }).compile();
    catalog = module.get(WorkshopCatalogLineService);
    labor = module.get(LaborService);
    mockPrisma.$transaction.mockImplementation(
      (callback: (tx: typeof mockPrisma) => unknown) => callback(mockPrisma),
    );
    mockPrisma.brand.findMany.mockResolvedValue([]);
    mockPrisma.vehicleMakeAlias.findMany.mockResolvedValue([]);
    mockPrisma.$queryRaw.mockResolvedValue([
      {
        id: ORDER_ID,
        status: WorkshopOrderStatus.INTAKE,
        purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      },
    ]);
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: TASK_ID,
      tenant_id: TENANT_ID,
      workshop_order_id: ORDER_ID,
      line_items_version: 3,
      workshop_order: {
        status: WorkshopOrderStatus.INTAKE,
        purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
        vehicle_id: VEHICLE_ID,
      },
    });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.workshopTaskLineItem.findFirst.mockResolvedValue(null);
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([]);
    mockPrisma.workshopTask.findMany.mockResolvedValue([]);
    mockPrisma.workshopTaskLineItem.create.mockResolvedValue({
      id: 'line',
      type: 'LABOR',
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal(HOURLY_RATE),
    });
    mockPrisma.laborCategory.findFirst.mockResolvedValue({
      id: CATEGORY_ID,
      default_hourly_rate: new Prisma.Decimal(HOURLY_RATE),
      default_internal_cost_rate: null,
    });
    mockPrisma.laborOperation.findFirst.mockResolvedValue({
      id: OPERATION_ID,
      standard_aw: new Prisma.Decimal(1.5),
      hourly_rate: new Prisma.Decimal(HOURLY_RATE),
    });
    mockPrisma.laborFitment.findMany.mockResolvedValue([]);
    mockPrisma.vehicle.findFirst.mockResolvedValue({
      make: 'BMW',
      model: '320d',
      year: 2020,
      engine_code: null,
      make_brand_id: 7,
    });
    mockPrisma.customer.findFirst.mockResolvedValue({
      labor_price_group: null,
    });
  });

  const expectParity = async (
    tenantMinutes: number,
    concernMinutes: number | null,
    hours: string,
  ) => {
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      aw_minutes: tenantMinutes,
      default_labor_category_id: null,
    });
    mockPrisma.catalogOemConcernMake.findFirst.mockResolvedValue(
      concernMinutes === null
        ? null
        : { concern: { aw_minutes: concernMinutes } },
    );

    const internal = await labor.resolve(
      OPERATION_ID,
      VEHICLE_ID,
      'customer-1',
    );

    await catalog.addLineFromCatalog(ORDER_ID, TASK_ID, {
      hitToken: signCatalogHitPayload({
        tenantId: TENANT_ID,
        workshopOrderId: ORDER_ID,
        vehicleId: VEHICLE_ID,
        taskId: TASK_ID,
        concern: 'LABOR',
        sourceSystem: 'haynes',
        externalId: 'external-labor-1',
        name: 'Brake inspection',
        externalOperationCode: 'HN-BRAKE',
        standardAw: 1.5,
        plannedHours: null,
      } as never),
      laborCategoryId: CATEGORY_ID,
    });
    const catalogData = mockPrisma.workshopTaskLineItem.create.mock.calls[0][0]
      .data as {
      quantity: Prisma.Decimal;
      unit_price: Prisma.Decimal;
    };

    expect(internal.standardAw).toBe(1.5);
    expect(internal.standardHours).toBe(Number(hours));
    expect(catalogData.quantity.toString()).toBe(hours);
    const hourlyRate = Number(catalogData.unit_price);
    expect(internal.hourlyRate).toBe(hourlyRate);
    expect(Number(internal.standardHours) * internal.hourlyRate).toBeCloseTo(
      Number(catalogData.quantity) * hourlyRate,
      6,
    );
  };

  it('1.5 AW at 6 min/AW: same hours and price internally and from the catalog', () =>
    expectParity(6, null, '0.15'));

  it('1.5 AW with a make concern of 5 min/AW: same hours and price', () =>
    expectParity(6, 5, '0.125'));

  it('1.5 AW at a tenant default of 10 min/AW: same hours and price', () =>
    expectParity(10, null, '0.25'));

  it('the search lists the hours the catalog line gets for the same AW', async () => {
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      aw_minutes: 6,
    });
    mockPrisma.laborOperation.findMany.mockResolvedValue([
      {
        id: OPERATION_ID,
        code: 'BRK-003',
        description: 'Brake pads',
        standard_aw: new Prisma.Decimal(1.5),
        hourly_rate: new Prisma.Decimal(HOURLY_RATE),
        category: null,
      },
    ]);
    mockPrisma.laborOperation.count.mockResolvedValue(1);
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: ORDER_ID,
      vehicle: { make_brand_id: null },
    });

    const result = await labor.search('BRK', ORDER_ID);

    expect(result.data[0].standardAw).toBe(1.5);
    expect(result.data[0].standardHours).toBe(0.15);
  });

  it('a fitment time is converted the same way as the operation time', async () => {
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      aw_minutes: 6,
    });
    mockPrisma.catalogOemConcernMake.findFirst.mockResolvedValue(null);
    mockPrisma.laborFitment.findMany.mockResolvedValue([
      {
        id: 'fit-1',
        labor_operation_id: OPERATION_ID,
        make: 'BMW',
        model: '320d',
        year_from: null,
        year_to: null,
        engine_code: null,
        standard_aw: new Prisma.Decimal(20),
      },
    ]);

    const internal = await labor.resolve(OPERATION_ID, VEHICLE_ID);

    expect(internal.timeSource).toBe('FITMENT');
    expect(internal.standardHours).toBe(2);
  });

  const expectPlanParity = async (concernMinutes: number | null) => {
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      aw_minutes: 6,
    });
    mockPrisma.catalogOemConcernMake.findFirst.mockResolvedValue(
      concernMinutes === null
        ? null
        : { concern: { aw_minutes: concernMinutes } },
    );
    mockPrisma.workshopCommandPreset.findMany.mockResolvedValue([]);
    mockPrisma.laborOperation.findMany.mockResolvedValue([
      {
        id: OPERATION_ID,
        description: 'Brake pads',
        standard_aw: new Prisma.Decimal(1.5),
        hourly_rate: new Prisma.Decimal(HOURLY_RATE),
      },
    ]);
    const plan = await new WorkshopPositionPlanService(
      mockPrisma as never,
      {} as never,
    ).resolvePlan(TENANT_ID, 'site-1', {
      vehicle_id: VEHICLE_ID,
      position_lines: [{ labor_operation_id: OPERATION_ID }],
    });
    const internal = await labor.resolve(OPERATION_ID, VEHICLE_ID);

    const line = plan?.lines[0];
    expect(Number(line?.quantity)).toBe(internal.standardHours);
    expect(line?.netCents).toBe(
      Math.round(Number(internal.standardHours) * internal.hourlyRate * 100),
    );
  };

  it('the position plan of intake and booking packages gives the same hours and price', () =>
    expectPlanParity(null));

  it('the position plan uses the make concern minutes like the order editor', () =>
    expectPlanParity(5));
});
