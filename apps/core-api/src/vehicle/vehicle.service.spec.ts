import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '@prisma/client';
import { VEHICLE_IDENTITY_RESET } from './vehicle-identity.util.js';
import { VehiclePersistenceService } from './vehicle-persistence.service.js';
import { InvoiceReadScopeService } from '../sales/invoice-read-scope.service.js';
import { VehiclePickerlDueService } from './vehicle-pickerl-due.service.js';
import { VehiclePickerlBarrierService } from './vehicle-pickerl-barrier.service.js';
import { VehicleWriteService } from './vehicle-write.service.js';
import { CustomerConsentService } from '../customer-consent/customer-consent.service.js';
import { CustomerContactHintService } from '../customer-consent/customer-contact-hint.service.js';
import { AuditService } from '../audit/audit.service.js';
import { VehicleService } from './vehicle.service.js';
import { SiteContextService } from '../site/site-context.service.js';

describe('VehicleService', () => {
  const tenantId = 'tenant-1';
  const vehicleId = 'vehicle-1';
  let service: VehicleService;
  let pickerlBarriers: { loadBarrierFlags: jest.Mock };
  let prisma: {
    vehicle: {
      create: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      updateMany: jest.Mock;
      findFirstOrThrow: jest.Mock;
    };
    customer: { findFirst: jest.Mock; findMany: jest.Mock };
    brand: { findFirst: jest.Mock };
    vehicleMakeAlias: { findFirst: jest.Mock };
    externalIdMapping: { findMany: jest.Mock };
    vehicleParty: { findMany: jest.Mock; create: jest.Mock };
    workshopOrder: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
    };
    salesOrder: { findMany: jest.Mock };
    invoice: { count: jest.Mock; findMany: jest.Mock };
    legacyDocument: { findMany: jest.Mock };
    pickerlContactLog: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let tenantContext: { getTenantId: jest.Mock };

  beforeEach(async () => {
    prisma = {
      vehicle: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        updateMany: jest.fn(),
        findFirstOrThrow: jest.fn(),
      },
      customer: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      brand: { findFirst: jest.fn().mockResolvedValue(null) },
      vehicleMakeAlias: { findFirst: jest.fn().mockResolvedValue(null) },
      externalIdMapping: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleParty: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockImplementation(async ({ data }) => data),
      },
      workshopOrder: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      salesOrder: { findMany: jest.fn().mockResolvedValue([]) },
      invoice: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      legacyDocument: { findMany: jest.fn().mockResolvedValue([]) },
      pickerlContactLog: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(
      (callback: (tx: typeof prisma) => unknown) => callback(prisma),
    );
    tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(tenantId),
    };

    pickerlBarriers = {
      loadBarrierFlags: jest.fn().mockResolvedValue({}),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VehicleService,
        VehiclePersistenceService,
        VehicleWriteService,
        VehiclePickerlDueService,
        {
          provide: InvoiceReadScopeService,
          useValue: {
            siteWhere: jest
              .fn()
              .mockResolvedValue({ site_id: { in: ['site-1'] } }),
          },
        },
        {
          provide: CustomerConsentService,
          useValue: {
            loadPhoneConsentBySite: jest.fn().mockResolvedValue([]),
            loadPhoneContactStateBySite: jest.fn().mockResolvedValue([]),
            revokePhonePickerlConsents: jest.fn(),
          },
        },
        {
          provide: CustomerContactHintService,
          useValue: {
            loadHints: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: AuditService,
          useValue: {
            recordTenantMutation: jest.fn(),
          },
        },
        {
          provide: VehiclePickerlBarrierService,
          useValue: {
            ...pickerlBarriers,
            loadBarrierFlagsByVehicleIds: jest
              .fn()
              .mockImplementation(async (_tenantId, ids: string[]) => {
                const map = new Map<string, Record<string, never>>();
                for (const id of ids) {
                  map.set(id, {});
                }
                return map;
              }),
          },
        },
        { provide: PrismaService, useValue: prisma },
        { provide: TenantContextService, useValue: tenantContext },
        {
          provide: SiteContextService,
          useValue: {
            listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
            resolveSiteId: jest.fn().mockResolvedValue('site-1'),
            getSiteId: jest.fn().mockResolvedValue('site-1'),
          },
        },
      ],
    }).compile();

    service = module.get(VehicleService);
  });

  it('searches exact legacy vehicle numbers across sources within the tenant', async () => {
    prisma.externalIdMapping.findMany.mockResolvedValue([
      { entity_id: 'vehicle-1' },
      { entity_id: 'vehicle-2' },
    ]);
    prisma.vehicle.findMany.mockResolvedValue([]);
    prisma.vehicle.count.mockResolvedValue(0);

    await service.findAll({ search: '00123' });

    expect(prisma.externalIdMapping.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: tenantId,
        entity_type: 'VEHICLE',
        external_id: '00123',
      },
      select: { entity_id: true },
    });
    expect(prisma.vehicle.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: tenantId,
      OR: expect.arrayContaining([{ id: { in: ['vehicle-1', 'vehicle-2'] } }]),
    });
    expect(prisma.vehicle.count.mock.calls[0][0].where).toEqual(
      prisma.vehicle.findMany.mock.calls[0][0].where,
    );
  });

  it('loads legacy vehicle numbers in one lookup for the whole page', async () => {
    prisma.vehicle.findMany.mockResolvedValue([
      { id: 'vehicle-1' },
      { id: 'vehicle-2' },
    ]);
    prisma.vehicle.count.mockResolvedValue(2);
    prisma.externalIdMapping.findMany.mockResolvedValue([
      {
        entity_id: 'vehicle-1',
        source_system: 'legacy_system:company_a',
        external_id: '00123',
      },
      {
        entity_id: 'vehicle-2',
        source_system: 'legacy_system:company_b',
        external_id: '00123',
      },
    ]);

    const result = await service.findAll({ page: 1, pageSize: 25 });

    expect(
      result.data?.map((vehicle) => ({
        id: vehicle.id,
        legacy_ids: Reflect.get(vehicle, 'legacy_ids'),
      })),
    ).toEqual([
      {
        id: 'vehicle-1',
        legacy_ids: [
          { source_system: 'legacy_system:company_a', external_id: '00123' },
        ],
      },
      {
        id: 'vehicle-2',
        legacy_ids: [
          { source_system: 'legacy_system:company_b', external_id: '00123' },
        ],
      },
    ]);
    expect(prisma.externalIdMapping.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.externalIdMapping.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: tenantId,
      entity_type: 'VEHICLE',
      entity_id: { in: ['vehicle-1', 'vehicle-2'] },
    });
  });

  it('clears identity fields when the plate changes', async () => {
    const refetchedVehicle = {
      id: vehicleId,
      vin: 'WVWZZZ1KZ8W000001',
      plate: 'PLATE-2',
      customer: null,
    };
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
      })
      .mockResolvedValueOnce(refetchedVehicle);
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.update(vehicleId, { plate: 'PLATE-2' });

    expect(result).toEqual(refetchedVehicle);

    expect(prisma.vehicle.findFirst).toHaveBeenNthCalledWith(1, {
      where: { id: vehicleId, tenant_id: tenantId },
      select: {
        id: true,
        vin: true,
        plate: true,
        year: true,
        identity_resolution_generation: true,
        identity_resolution_token: true,
      },
    });
    expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
        identity_resolution_generation: null,
        identity_resolution_token: null,
      },
      data: expect.objectContaining({
        plate: 'PLATE-2',
        ...VEHICLE_IDENTITY_RESET,
      }),
    });
    expect(prisma.vehicle.findFirst).toHaveBeenNthCalledWith(2, {
      where: { id: vehicleId, tenant_id: tenantId },
      include: { customer: true },
    });
  });

  it('finds an existing Pickerl order in the authorized sites of the tenant and flags the active site', async () => {
    prisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      order_number: 'WO-57A-1',
      site_id: 'site-1',
      site: { name: 'Graz' },
      scheduled_start_at: new Date('2027-01-08T08:00:00.000Z'),
      tasks: [{ id: 'task-1', status: 'NOT_STARTED' }],
    });

    await expect(
      service.findOpenPickerlWorkshopOrder(vehicleId),
    ).resolves.toEqual({
      id: 'order-1',
      order_number: 'WO-57A-1',
      site_id: 'site-1',
      site_name: 'Graz',
      is_active_site: true,
      scheduled_start_at: '2027-01-08T08:00:00.000Z',
      pickerl_task_id: 'task-1',
      pickerl_task_status: 'NOT_STARTED',
    });

    expect(prisma.workshopOrder.findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: tenantId,
        site_id: { in: ['site-1'] },
        vehicle_id: vehicleId,
        status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
        inspections: {
          some: {
            inspection_template: {
              tenant_id: tenantId,
              code: 'PICKERL_57A_PREP',
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        order_number: true,
        site_id: true,
        site: { select: { name: true } },
        scheduled_start_at: true,
        tasks: {
          where: { tenant_id: tenantId, is_pickerl: true },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { id: true, status: true },
        },
      },
    });
  });

  it('loads pickerl barrier flags for vehicle detail', async () => {
    const barriers = { negativeBarrier: true };
    pickerlBarriers.loadBarrierFlags.mockResolvedValue(barriers);
    prisma.vehicle.findFirst.mockResolvedValue({
      id: vehicleId,
      customer: null,
      sales: [],
      inspection_records: [],
      first_registration_date: null,
    });

    await service.findOne(vehicleId);

    expect(pickerlBarriers.loadBarrierFlags).toHaveBeenCalledWith(
      tenantId,
      vehicleId,
    );
  });

  it('does not expose identity resolution state in the vehicle detail response', async () => {
    const vehicle = {
      id: vehicleId,
      identity_resolution_generation: 'generation-1',
      identity_resolution_token: 'token-1',
      customer: null,
      sales: [],
    };
    prisma.vehicle.findFirst.mockResolvedValue(vehicle);

    await expect(service.findOne(vehicleId)).resolves.toEqual({
      id: vehicleId,
      customer: null,
      legacy_ids: [],
      sales: [],
      parties: [],
      open_due_dates: [],
      open_notices: [],
      open_sales_orders: [],
      open_workshop_orders: [],
      other_customers: [],
      workshop_orders_meta: expect.objectContaining({ totalCount: 0 }),
      invoices_meta: expect.objectContaining({ totalCount: 0 }),
      pickerl_due: expect.objectContaining({
        status: 'UNKNOWN',
        due_month: null,
      }),
    });
  });

  it('does not expose Kaufvertrag archive internals of nested sales in the vehicle detail response', async () => {
    prisma.vehicle.findFirst.mockResolvedValue({
      id: vehicleId,
      customer: null,
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
      sales: [
        {
          id: 'sale-1',
          kaufvertrag_snapshot: { seller: { name: 'Demo Autohaus GmbH' } },
          kaufvertrag_snapshot_sha256: 'a'.repeat(64),
          kaufvertrag_archive_bucket: 'pdf-archive-bucket',
          kaufvertrag_archive_key:
            'vehicle-sale-kaufvertrag-archives/tenant-1/sale-1/aaaa/kaufvertrag-brand-v1.pdf',
          kaufvertrag_archive_generation: '101',
          kaufvertrag_archive_sha256: 'b'.repeat(64),
          kaufvertrag_generated_at: new Date('2026-10-09T10:00:00.000Z'),
          kaufvertrag_generation_error: null,
        },
      ],
    });

    const result = await service.findOne(vehicleId);

    expect(result.sales).toEqual([
      {
        id: 'sale-1',
        kaufvertrag_generated_at: new Date('2026-10-09T10:00:00.000Z'),
        kaufvertrag_generation_error: null,
        gewaehrleistung_status: null,
        gewaehrleistung_ends_on_expired: false,
        presumption_ends_on_expired: false,
      },
    ]);
  });

  it('does not expose identity resolution state in vehicle list responses', async () => {
    const vehicle = {
      id: vehicleId,
      identity_resolution_generation: 'generation-1',
      identity_resolution_token: 'token-1',
      customer: null,
    };
    prisma.vehicle.findMany.mockResolvedValue([vehicle]);
    prisma.vehicle.count.mockResolvedValue(1);

    await expect(service.findAll({})).resolves.toEqual({
      data: [{ id: vehicleId, customer: null, legacy_ids: [] }],
      meta: {
        total: 1,
        page: 1,
        pageSize: 50,
        pageCount: 1,
      },
    });
  });

  it('clamps a page size above the cap and reports the size it used (AUT-807)', async () => {
    prisma.vehicle.findMany.mockResolvedValue([]);
    prisma.vehicle.count.mockResolvedValue(7200);

    const result = await service.findAll({ page: 3, pageSize: 200 });

    expect(prisma.vehicle.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 100, take: 50 }),
    );
    expect(result.meta).toEqual({
      total: 7200,
      page: 3,
      pageSize: 50,
      pageCount: 144,
    });
  });

  it('redacts dealer operational fields outside the authorized lot sites', async () => {
    prisma.vehicle.findMany.mockResolvedValue([
      {
        id: vehicleId,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2020,
        inventory_role: 'USED',
        stock_status: 'RESERVED',
        location_id: 'lot-site-2',
        location: { id: 'lot-site-2', site_id: 'site-2' },
        reserved_for_customer_id: 'customer-2',
        reserved_for_customer: { id: 'customer-2' },
        customer: null,
      },
    ]);
    prisma.vehicle.count.mockResolvedValue(1);

    const result = await service.findAll({});
    const [vehicle] = result.data ?? [];

    expect(vehicle.location_id ?? null).toBeNull();
    expect(vehicle.site_id ?? null).toBeNull();
    expect(vehicle.location ?? null).toBeNull();
    expect(vehicle.stock_status ?? null).toBeNull();
    expect(vehicle.inventory_role ?? null).toBeNull();
    expect(vehicle.reserved_for_customer_id ?? null).toBeNull();
    expect(vehicle.reserved_for_customer ?? null).toBeNull();
  });

  it('scopes vehicle detail site-owned histories to authorized sites', async () => {
    prisma.vehicle.findFirst.mockResolvedValue({
      id: vehicleId,
      customer: null,
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
      sales: [],
    });

    await service.findOne(vehicleId);

    expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          sales_orders: expect.objectContaining({
            where: { site_id: { in: ['site-1'] } },
          }),
          workshop_orders: expect.objectContaining({
            where: { tenant_id: tenantId, site_id: { in: ['site-1'] } },
          }),
        }),
      }),
    );
  });

  describe('vehicle detail history (AUT-3635)', () => {
    const siteScoped = {
      tenant_id: 'tenant-1',
      vehicle_id: 'vehicle-1',
      site_id: { in: ['site-1'] },
    };
    const oldOpenOrder = { id: 'wo-old', status: 'IN_PROGRESS' };

    beforeEach(() => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: vehicleId,
        customer: null,
        sales: [],
      });
      prisma.workshopOrder.findMany.mockResolvedValue([oldOpenOrder]);
      prisma.workshopOrder.count.mockResolvedValue(35);
      prisma.invoice.count.mockResolvedValue(32);
    });

    it('loads every open order without a row limit, inside tenant and sites', async () => {
      const result = await service.findOne(vehicleId);

      expect(result.open_workshop_orders).toEqual([oldOpenOrder]);
      const workshopArgs = prisma.workshopOrder.findMany.mock.calls[0][0];
      expect(workshopArgs.where).toEqual({
        ...siteScoped,
        status: { notIn: ['INVOICED', 'CANCELLED'] },
      });
      expect(workshopArgs).not.toHaveProperty('take');
      const salesArgs = prisma.salesOrder.findMany.mock.calls[0][0];
      expect(salesArgs.where).toEqual({
        ...siteScoped,
        // DELIVERED is not in the list: it is still to be invoiced (AUT-4530).
        status: { notIn: ['INVOICED', 'CANCELLED', 'QUOTE_REJECTED'] },
      });
      expect(salesArgs).not.toHaveProperty('take');
    });

    it('names the totals and pages both histories', async () => {
      const result = await service.findOne(vehicleId, { historyPage: 2 });

      expect(result.workshop_orders_meta).toEqual({
        page: 2,
        pageSize: 20,
        totalCount: 35,
        pageCount: 2,
        hasMore: false,
      });
      expect(result.invoices_meta.totalCount).toBe(32);
      const { include } = prisma.vehicle.findFirst.mock.calls[0][0];
      expect(include.workshop_orders).toMatchObject({ skip: 20, take: 20 });
      expect(include.invoices).toMatchObject({
        skip: 20,
        take: 20,
        where: { tenant_id: tenantId, site_id: { in: ['site-1'] } },
      });
      expect(prisma.workshopOrder.count).toHaveBeenCalledWith({
        where: siteScoped,
      });
      expect(prisma.invoice.count).toHaveBeenCalledWith({
        where: {
          tenant_id: tenantId,
          vehicle_id: vehicleId,
          site_id: { in: ['site-1'] },
        },
      });
    });

    it('returns empty lists and zero totals for a vehicle without history', async () => {
      prisma.workshopOrder.findMany.mockResolvedValue([]);
      prisma.workshopOrder.count.mockResolvedValue(0);
      prisma.invoice.count.mockResolvedValue(0);

      const result = await service.findOne(vehicleId);

      expect(result.open_workshop_orders).toEqual([]);
      expect(result.open_sales_orders).toEqual([]);
      expect(result.invoices_meta).toMatchObject({
        totalCount: 0,
        hasMore: false,
      });
    });
  });

  it('throws NotFoundException when the tenant-scoped update affects no rows', async () => {
    prisma.vehicle.findFirst.mockResolvedValueOnce({
      id: vehicleId,
      vin: 'WVWZZZ1KZ8W000001',
      plate: 'PLATE-1',
    });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.update(vehicleId, { plate: 'PLATE-2' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('throws NotFoundException when the tenant-scoped refetch is null', async () => {
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
      })
      .mockResolvedValueOnce(null);
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.update(vehicleId, { plate: 'PLATE-2' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('clears identity fields when the VIN changes', async () => {
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
      })
      .mockResolvedValueOnce({ id: vehicleId, customer: null });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    await service.update(vehicleId, { vin: ' wvwzzz1kz8w000002 ' });

    expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
        identity_resolution_generation: null,
        identity_resolution_token: null,
      },
      data: expect.objectContaining({
        vin: 'WVWZZZ1KZ8W000002',
        ...VEHICLE_IDENTITY_RESET,
      }),
    });
  });

  it('canonicalizes the VIN before creating a vehicle', async () => {
    const createdVehicle = { id: vehicleId, vin: 'VF1ABC12345678901' };
    prisma.vehicle.create.mockResolvedValue(createdVehicle);

    await expect(
      service.create({
        make: 'Peugeot',
        model: '308',
        year: 2024,
        vin: ' vf1abc12345678901 ',
      }),
    ).resolves.toEqual(createdVehicle);

    expect(prisma.vehicle.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        vin: 'VF1ABC12345678901',
      }),
      include: { customer: true },
    });
  });

  it('AUT-2574: create returns a hint when the first registration is before the production year', async () => {
    prisma.vehicle.create.mockResolvedValue({
      id: vehicleId,
      year: 2024,
      first_registration_date: new Date('2023-05-01T00:00:00.000Z'),
    });

    await expect(
      service.create({
        make: 'Peugeot',
        model: '308',
        year: 2024,
        first_registration_date: '2023-05-01',
      }),
    ).resolves.toMatchObject({
      id: vehicleId,
      warnings: ['FIRST_REGISTRATION_BEFORE_PRODUCTION_YEAR'],
    });
  });

  it('AUT-2574: create has no hint when the registration is in the production year', async () => {
    prisma.vehicle.create.mockResolvedValue({
      id: vehicleId,
      year: 2024,
      first_registration_date: new Date('2024-05-01T00:00:00.000Z'),
    });

    const saved = await service.create({
      make: 'Peugeot',
      model: '308',
      year: 2024,
      first_registration_date: '2024-05-01',
    });

    expect(saved).not.toHaveProperty('warnings');
  });

  it('sets plate_normalized when creating a vehicle', async () => {
    prisma.vehicle.create.mockResolvedValue({ id: vehicleId });

    await service.create({
      make: 'Peugeot',
      model: '308',
      year: 2024,
      plate: 'w 12345-a',
    });

    expect(prisma.vehicle.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        plate: 'W 12345-A',
        plate_normalized: 'W12345A',
      }),
      include: { customer: true },
    });
  });

  it('persists a blank VIN as null when creating a vehicle', async () => {
    const createdVehicle = { id: vehicleId, vin: null };
    prisma.vehicle.create.mockResolvedValue(createdVehicle);

    await expect(
      service.create({
        make: 'Peugeot',
        model: '308',
        year: 2024,
        vin: '   ',
      }),
    ).resolves.toEqual(createdVehicle);

    expect(prisma.vehicle.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ vin: null }),
      include: { customer: true },
    });
  });

  it('keeps a blank VIN nullable when updating a vehicle created without a VIN', async () => {
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: null,
        plate: null,
      })
      .mockResolvedValueOnce({ id: vehicleId, vin: null, customer: null });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    await service.update(vehicleId, { vin: '   ' });

    expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ vin: null }),
      data: expect.objectContaining({ vin: null }),
    });
  });

  it('does not clear identity fields for an equivalent plate value', async () => {
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: ' plate-1 ',
      })
      .mockResolvedValueOnce({ id: vehicleId, customer: null });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    await service.update(vehicleId, { plate: 'PLATE-1' });

    const updateData = prisma.vehicle.updateMany.mock.calls[0][0].data;
    expect(updateData).toEqual({
      plate: 'PLATE-1',
      plate_normalized: 'PLATE1',
    });
  });

  it('does not clear identity fields when updating an equivalent normalized VIN', async () => {
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: ' wvwzzz1kz8w000001 ',
        plate: 'PLATE-1',
      })
      .mockResolvedValueOnce({ id: vehicleId, customer: null });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    await service.update(vehicleId, { vin: 'WVWZZZ1KZ8W000001' });

    const updateData = prisma.vehicle.updateMany.mock.calls[0][0].data;
    expect(updateData).toEqual({ vin: 'WVWZZZ1KZ8W000001' });
  });

  it('does not clear identity fields for an unrelated scalar edit', async () => {
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
      })
      .mockResolvedValueOnce({ id: vehicleId, customer: null });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    await service.update(vehicleId, { make: 'Updated Make' });

    const updateData = prisma.vehicle.updateMany.mock.calls[0][0].data;
    expect(updateData).toEqual({ make: 'Updated Make', make_brand_id: null });
  });

  it('rejects a stale update after identity resolution advances the generation', async () => {
    prisma.vehicle.findFirst.mockImplementation(async (args) => {
      if (args.select) {
        return {
          id: vehicleId,
          vin: 'WVWZZZ1KZ8W000001',
          plate: 'PLATE-1',
          identity_resolution_generation: 'generation-1',
          identity_resolution_token: null,
        };
      }
      return {
        id: vehicleId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
        customer: null,
      };
    });
    prisma.vehicle.updateMany.mockImplementation(async ({ where }) => ({
      count: where.identity_resolution_generation === 'generation-2' ? 1 : 0,
    }));

    await expect(
      service.update(vehicleId, { plate: 'PLATE-2' }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
        identity_resolution_generation: 'generation-1',
        identity_resolution_token: null,
      },
      data: expect.objectContaining({ plate: 'PLATE-2' }),
    });
  });

  describe('create edge cases', () => {
    it('throws NotFoundException when customer does not exist', async () => {
      prisma.customer.findFirst.mockResolvedValue(null);

      await expect(
        service.create({
          make: 'Toyota',
          model: 'Corolla',
          year: 2022,
          customer_id: 'nonexistent-customer',
        }),
      ).rejects.toThrow(
        new NotFoundException(
          'Customer with ID nonexistent-customer not found',
        ),
      );
    });

    it('connects customer when customer exists', async () => {
      prisma.customer.findFirst.mockResolvedValue({ id: 'cust-1' });
      prisma.vehicle.create.mockResolvedValue({
        id: 'veh-1',
        tenant_id: tenantId,
      });
      prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehicle.findFirstOrThrow.mockResolvedValue({
        id: 'veh-1',
        customer: { id: 'cust-1' },
      });

      await expect(
        service.create({
          make: 'Toyota',
          model: 'Corolla',
          year: 2022,
          customer_id: 'cust-1',
        }),
      ).resolves.toEqual({ id: 'veh-1', customer: { id: 'cust-1' } });

      // customer_id is written by the party writer, together with the first OWNER.
      expect(prisma.vehicle.create.mock.calls[0][0].data).not.toHaveProperty(
        'customer_id',
      );
      expect(prisma.vehicle.create.mock.calls[0][0].data).toMatchObject({
        tenant_id: tenantId,
      });
      expect(prisma.vehicleParty.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          vehicle_id: 'veh-1',
          customer_id: 'cust-1',
          role: 'OWNER',
          source: 'MANUAL',
        }),
      });
      expect(prisma.vehicle.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'veh-1', tenant_id: tenantId },
        data: { customer_id: 'cust-1' },
      });
    });

    it('throws ConflictException with field names on P2002 error', async () => {
      const error = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint violation',
        {
          code: 'P2002',
          clientVersion: '5.0.0',
          meta: { target: ['vin', 'plate'] },
        },
      );
      prisma.vehicle.create.mockRejectedValue(error);

      await expect(
        service.create({ make: 'Toyota', model: 'Corolla', year: 2022 }),
      ).rejects.toThrow(
        new ConflictException('Unique constraint failed on fields: vin, plate'),
      );
    });

    it('throws ConflictException with default message on P2002 error without target', async () => {
      const error = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint violation',
        { code: 'P2002', clientVersion: '5.0.0' },
      );
      prisma.vehicle.create.mockRejectedValue(error);

      await expect(
        service.create({ make: 'Toyota', model: 'Corolla', year: 2022 }),
      ).rejects.toThrow(new ConflictException('Unique constraint violation'));
    });

    const vinUniqueError = () =>
      new Prisma.PrismaClientKnownRequestError('Unique constraint violation', {
        code: 'P2002',
        clientVersion: '5.0.0',
      });
    const existingHolder = {
      id: 'veh-existing',
      make: 'VW',
      model: 'Golf VII',
      plate: 'W-12345AB',
      customer: {
        first_name: 'Max',
        last_name: 'Mustermann',
        company_name: null,
      },
    };

    it('names the vehicle of the same tenant that holds the VIN on create (AUT-1747)', async () => {
      prisma.vehicle.create.mockRejectedValue(vinUniqueError());
      prisma.vehicle.findFirst.mockResolvedValue(existingHolder);

      await expect(
        service.create({
          make: 'VW',
          model: 'Golf',
          year: 2020,
          vin: 'wvw zzz 1kz 8w 123456',
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'VEHICLE_VIN_DUPLICATE',
          existingVehicleId: 'veh-existing',
          existingVehicleLabel: 'VW Golf VII, W-12345AB (Max Mustermann)',
        },
      });
      expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: tenantId, vin: 'WVWZZZ1KZ8W123456' },
        }),
      );
    });

    it('keeps the generic conflict when no vehicle of the tenant holds the VIN', async () => {
      prisma.vehicle.create.mockRejectedValue(vinUniqueError());
      prisma.vehicle.findFirst.mockResolvedValue(null);

      await expect(
        service.create({
          make: 'VW',
          model: 'Golf',
          year: 2020,
          vin: 'WVWZZZ1KZ8W123456',
        }),
      ).rejects.toThrow(new ConflictException('Unique constraint violation'));
    });

    it('rethrows unexpected errors on create', async () => {
      prisma.vehicle.create.mockRejectedValue(
        new Error('Database unavailable'),
      );

      await expect(
        service.create({ make: 'Toyota', model: 'Corolla', year: 2022 }),
      ).rejects.toThrow('Database unavailable');
    });
  });

  describe('update edge cases', () => {
    it('throws NotFoundException when vehicle to update is not found', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(null);

      await expect(
        service.update('nonexistent-id', { make: 'Ford' }),
      ).rejects.toThrow(
        new NotFoundException('Vehicle with ID nonexistent-id not found'),
      );
    });

    it('throws NotFoundException when customer on update does not exist', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: vehicleId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
      });
      prisma.customer.findFirst.mockResolvedValue(null);

      await expect(
        service.update(vehicleId, { customer_id: 'bad-cust' }),
      ).rejects.toThrow(
        new NotFoundException('Customer with ID bad-cust not found'),
      );
    });

    it('throws ConflictException on P2002 error during update', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: vehicleId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
      });
      const error = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint violation',
        { code: 'P2002', clientVersion: '5.0.0', meta: { target: ['plate'] } },
      );
      prisma.vehicle.updateMany.mockRejectedValue(error);

      await expect(
        service.update(vehicleId, { plate: 'TAKEN-PLATE' }),
      ).rejects.toThrow(
        new ConflictException('Unique constraint failed on fields: plate'),
      );
    });

    it('names the vehicle that holds the VIN on update and excludes the vehicle itself (AUT-1747)', async () => {
      prisma.vehicle.findFirst
        .mockResolvedValueOnce({
          id: vehicleId,
          vin: 'WVWZZZ1KZ8W000001',
          plate: 'PLATE-1',
        })
        .mockResolvedValueOnce({
          id: 'veh-existing',
          make: 'Audi',
          model: 'A4',
          plate: null,
          customer: null,
        });
      prisma.vehicle.updateMany.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError(
          'Unique constraint violation',
          {
            code: 'P2002',
            clientVersion: '5.0.0',
          },
        ),
      );

      await expect(
        service.update(vehicleId, { vin: 'WVWZZZ1KZ8W123456' }),
      ).rejects.toMatchObject({
        response: {
          code: 'VEHICLE_VIN_DUPLICATE',
          existingVehicleId: 'veh-existing',
          existingVehicleLabel: 'Audi A4',
        },
      });
      expect(prisma.vehicle.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: tenantId,
            vin: 'WVWZZZ1KZ8W123456',
            id: { not: vehicleId },
          },
        }),
      );
    });

    it('throws NotFoundException on P2025 error during update', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: vehicleId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
      });
      const error = new Prisma.PrismaClientKnownRequestError(
        'Record not found',
        { code: 'P2025', clientVersion: '5.0.0' },
      );
      prisma.vehicle.updateMany.mockRejectedValue(error);

      await expect(
        service.update(vehicleId, { make: 'Updated' }),
      ).rejects.toThrow(new NotFoundException('Vehicle not found'));
    });

    it('rethrows unexpected errors on update', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: vehicleId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
      });
      prisma.vehicle.updateMany.mockRejectedValue(new Error('Connection lost'));

      await expect(
        service.update(vehicleId, { make: 'Updated' }),
      ).rejects.toThrow('Connection lost');
    });
  });

  describe('findOne edge cases', () => {
    it('throws NotFoundException when vehicle is not found', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(null);

      await expect(service.findOne('nonexistent-id')).rejects.toThrow(
        new NotFoundException('Vehicle with ID nonexistent-id not found'),
      );
    });
  });

  describe('findAll ordering and search', () => {
    it('applies search filters and sort params', async () => {
      prisma.vehicle.findMany.mockResolvedValue([]);
      prisma.vehicle.count.mockResolvedValue(0);

      await service.findAll({
        search: 'BMW',
        page: 2,
        pageSize: 10,
        sortField: 'make',
        sortDirection: 'asc',
      });

      expect(prisma.vehicle.findMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          tenant_id: tenantId,
          OR: expect.arrayContaining([
            { search_key: { contains: 'bmw' } },
          ]),
        }),
        include: {
          customer: true,
          location: true,
          reserved_for_customer: true,
        },
        skip: 10,
        take: 10,
        orderBy: [{ make: 'asc' }, { id: 'asc' }],
      });
    });
  });
});
