import type { AuditService } from '../audit/audit.service.js';
import type { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  VehicleInventoryRole,
  VehiclePurchaseStatus,
  VehicleStockStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  buildPatchUpdateData,
  buildVehicleListWhere,
  DEALER_INVENTORY_ROLES,
  mapDraftVehiclePurchase,
  mapStockVehicle,
  validatePatchTransitions,
  VehicleStockQueryService,
} from './vehicle-stock-query.service.js';
import type { PatchVehicleStockDto } from './dto/patch-vehicle-stock.dto.js';

describe('VehicleStockQueryService', () => {
  const tenantId = 'tenant-1';
  let service: VehicleStockQueryService;
  let prisma: {
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
    vehicle: {
      count: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
      updateMany: jest.Mock;
    };
    vehiclePurchase: {
      count: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
    };
    vehicleListing: { findFirst: jest.Mock };
    storageLocation: { findFirst: jest.Mock };
    customer: { findFirst: jest.Mock; findMany: jest.Mock };
    auditLog: { findMany: jest.Mock };
    vehicleDeposit: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      create: jest.Mock;
      updateMany: jest.Mock;
    };
    site: { findFirst: jest.Mock };
    financeSettings: { findFirst: jest.Mock };
    legalEntity: { findFirst: jest.Mock };
    loanerBooking: { findMany: jest.Mock };
    user: { findFirst: jest.Mock };
  };
  let audit: { recordTenantMutation: jest.Mock };
  let tenantContext: {
    getTenantId: jest.Mock;
    getAuthenticatedUser: jest.Mock;
  };
  let siteContext: { getSiteId: jest.Mock };

  beforeEach(() => {
    prisma = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'site-1', is_active: true }]),
      $transaction: jest.fn(
        async (callback: (tx: PrismaService) => Promise<unknown>) =>
          callback(prisma as unknown as PrismaService),
      ),
      vehicle: {
        count: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        updateMany: jest.fn(),
      },
      vehiclePurchase: {
        count: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn().mockResolvedValue({ id: 'purchase-1' }),
      },
      vehicleListing: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      storageLocation: {
        findFirst: jest.fn().mockResolvedValue({ id: 'loc-1' }),
      },
      customer: {
        findFirst: jest.fn().mockResolvedValue({ id: 'cust-1' }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      vehicleDeposit: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        updateMany: jest.fn(),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ legal_entity_id: null }),
      },
      financeSettings: {
        findFirst: jest.fn().mockResolvedValue({ lock_date: null }),
      },
      legalEntity: { findFirst: jest.fn().mockResolvedValue(null) },
      auditLog: { findMany: jest.fn().mockResolvedValue([]) },
      loanerBooking: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'user-1' }) },
    };
    audit = { recordTenantMutation: jest.fn() };
    tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(tenantId),
      getAuthenticatedUser: jest.fn().mockReturnValue({ userId: 'fb-1' }),
    };
    siteContext = { getSiteId: jest.fn().mockResolvedValue('site-1') };
    service = new VehicleStockQueryService(
      prisma as unknown as PrismaService,
      tenantContext as unknown as TenantContextService,
      siteContext as unknown as SiteContextService,
      {} as ScopeContextSnapshotService,
      audit as unknown as AuditService,
    );
  });

  describe('list', () => {
    it('does not expose identity resolution state from stock list vehicles', async () => {
      prisma.vehicle.count.mockResolvedValue(1);
      prisma.vehiclePurchase.count.mockResolvedValue(0);
      prisma.vehicle.findMany.mockResolvedValue([
        {
          id: 'vehicle-1',
          identity_resolution_generation: 'generation-1',
          identity_resolution_token: 'token-1',
          inventory_role: VehicleInventoryRole.USED,
          stock_status: VehicleStockStatus.IN_STOCK,
          reserved_for_customer: null,
          location: null,
          listings: [],
          media: [],
          _count: { notices: 1 },
        },
      ]);

      const result = await service.list({});

      expect(result.data[0]).not.toHaveProperty(
        'identity_resolution_generation',
      );
      expect(result.data[0]).not.toHaveProperty('identity_resolution_token');
      expect(result.data[0]).not.toHaveProperty('_count');
      expect(result.data[0]).toMatchObject({ open_notice_count: 1 });
    });

    it('lists only draft purchases for PURCHASE_DRAFT and never for other filters', async () => {
      prisma.vehicle.count.mockResolvedValue(1);
      prisma.vehiclePurchase.count.mockResolvedValue(1);
      prisma.vehiclePurchase.findMany.mockResolvedValue([
        {
          id: 'purchase-1',
          purchase_number: 'VP-1',
          make: 'BMW',
          model: '320d',
          year: 2020,
          vin: 'VIN123',
          plate: 'ZG-1234',
          color: 'Black',
          mileage: 50000,
          createdAt: new Date('2026-01-01'),
          updatedAt: new Date(),
        },
      ]);

      const drafts = await service.list({
        page: 1,
        limit: 10,
        stock_status: 'PURCHASE_DRAFT',
      });

      expect(drafts.meta.total).toBe(1);
      expect(prisma.vehicle.count).not.toHaveBeenCalled();
      expect(prisma.vehicle.findMany).not.toHaveBeenCalled();
      expect(drafts.data[0]).toMatchObject({
        id: 'purchase-1',
        draft_purchase_id: 'purchase-1',
        purchase_number: 'VP-1',
        stock_status: 'PURCHASE_DRAFT',
      });

      prisma.vehicle.findMany.mockResolvedValue([]);
      for (const stock_status of [undefined, 'ON_ORDER']) {
        prisma.vehiclePurchase.count.mockClear();
        prisma.vehiclePurchase.findMany.mockClear();
        await service.list({ page: 1, limit: 10, stock_status });
        expect(prisma.vehiclePurchase.count).not.toHaveBeenCalled();
        expect(prisma.vehiclePurchase.findMany).not.toHaveBeenCalled();
      }
    });

    it('limits persisted stock vehicles to the active site lot', async () => {
      prisma.vehicle.count.mockResolvedValue(0);
      prisma.vehiclePurchase.count.mockResolvedValue(0);
      prisma.vehicle.findMany.mockResolvedValue([]);

      await service.list({});

      expect(prisma.vehicle.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          location: { site_id: 'site-1' },
        }),
      });
    });
  });

  describe('list sorting', () => {
    it.each([
      ['asc', 'desc'],
      ['desc', 'asc'],
    ] as const)(
      'offset Standtage %s sorts the receipt date %s with missing dates last',
      async (direction, sort) => {
        prisma.vehicle.count.mockResolvedValue(0);
        prisma.vehiclePurchase.count.mockResolvedValue(0);
        prisma.vehicle.findMany.mockResolvedValue([]);

        await service.list({
          stock_status: 'IN_STOCK',
          sortField: 'stock_days',
          sortDirection: direction,
        });

        expect(prisma.vehicle.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            orderBy: [
              { stock_received_at: { sort, nulls: 'last' } },
              { id: 'asc' },
            ],
          }),
        );
      },
    );
  });

  describe('detail', () => {
    it('keeps the intake snapshot out of the stock preparation orders (AUT-3915)', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: 'vehicle-1',
        ledger_entries: [],
        sales: [],
        workshop_orders: [{ id: 'order-1', intake_snapshot: { order: {} } }],
      });

      const result = await service.detail('vehicle-1');

      expect(result).toHaveProperty('workshop_orders', [{ id: 'order-1' }]);
    });

    it('does not expose identity resolution state from stock detail vehicles', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: 'vehicle-1',
        identity_resolution_generation: 'generation-1',
        identity_resolution_token: 'token-1',
        ledger_entries: [],
        sales: [],
      });

      const result = await service.detail('vehicle-1');

      expect(result).not.toHaveProperty('identity_resolution_generation');
      expect(result).not.toHaveProperty('identity_resolution_token');
    });

    it('loads vendor and customer names of purchases for the origin links (AUT-1697)', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: 'vehicle-1',
        ledger_entries: [],
        sales: [],
        purchases: [],
      });

      await service.detail('vehicle-1');

      expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            purchases: expect.objectContaining({
              include: expect.objectContaining({
                vendor: { select: { id: true, name: true } },
                customer: expect.objectContaining({
                  select: expect.objectContaining({ id: true }),
                }),
              }),
            }),
          }),
        }),
      );
    });

    it('resolves reservation history names from the current customer, tenant-scoped (AUT-2667)', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: 'vehicle-1',
        ledger_entries: [],
        sales: [],
      });
      prisma.auditLog.findMany.mockResolvedValue([
        {
          id: 'a-1',
          occurred_at: new Date('2026-12-01T10:00:00.000Z'),
          actor_email: 'seller@example.com',
          before: { customer_id: 'cust-0', customer_name: 'Alt Gespeichert' },
          after: { customer_id: 'cust-1', customer_name: 'Alt Gespeichert' },
          diff: { event: 'RESERVATION_CHANGED' },
        },
        {
          id: 'a-2',
          occurred_at: new Date('2026-11-01T10:00:00.000Z'),
          actor_email: null,
          before: { customer_id: null },
          after: { customer_id: 'cust-other-tenant' },
          diff: { event: 'RESERVED' },
        },
      ]);
      prisma.customer.findMany.mockResolvedValue([
        {
          id: 'cust-0',
          first_name: 'Max',
          last_name: 'Muster',
          company_name: null,
        },
        {
          id: 'cust-1',
          first_name: 'Susi',
          last_name: 'Sorglos',
          company_name: null,
        },
      ]);

      const result = await service.detail('vehicle-1');

      expect(prisma.customer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: tenantId,
            id: {
              in: expect.arrayContaining([
                'cust-0',
                'cust-1',
                'cust-other-tenant',
              ]),
            },
          },
        }),
      );
      expect(result.reservation_history).toEqual([
        expect.objectContaining({
          customer_name: 'Susi Sorglos',
          previous_customer_name: 'Max Muster',
        }),
        expect.objectContaining({
          customer_name: null,
          previous_customer_name: null,
        }),
      ]);
      expect(JSON.stringify(result.reservation_history)).not.toContain(
        'Alt Gespeichert',
      );
    });

    it('does not expose Kaufvertrag archive internals of nested sales', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: 'vehicle-1',
        ledger_entries: [],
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

      const result = await service.detail('vehicle-1');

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

    it('throws NotFoundException when vehicle not found', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(null);

      await expect(service.detail('missing')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('limits nested sales to the current tenant and active site', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: 'vehicle-1',
        ledger_entries: [],
        sales: [],
      });

      await service.detail('vehicle-1');

      expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            sales: expect.objectContaining({
              where: { tenant_id: tenantId, site_id: 'site-1' },
            }),
          }),
        }),
      );
    });

    it('limits stock detail lookup to the active site lot', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(null);

      await expect(service.detail('vehicle-1')).rejects.toBeDefined();

      expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'vehicle-1',
            tenant_id: tenantId,
            location: { site_id: 'site-1' },
          },
        }),
      );
    });
  });

  describe('patch', () => {
    it('guards a lot change with the expected current location', async () => {
      prisma.vehicle.findFirst
        .mockResolvedValueOnce({
          id: 'vehicle-1',
          inventory_role: VehicleInventoryRole.USED,
          stock_status: VehicleStockStatus.IN_STOCK,
          location_id: 'lot-current',
          location: { id: 'lot-current', site_id: 'site-1' },
        })
        .mockResolvedValueOnce({
          id: 'vehicle-1',
          ledger_entries: [],
          sales: [],
        });
      prisma.storageLocation.findFirst.mockResolvedValue({ id: 'lot-next' });
      prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

      const moveRequest: PatchVehicleStockDto & {
        expectedLocationId: string;
      } = {
        location_id: 'lot-next',
        expectedLocationId: 'lot-current',
      };

      await service.patch('vehicle-1', moveRequest);

      expect(prisma.vehicle.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            location_id: 'lot-current',
            stock_status: {
              in: [
                VehicleStockStatus.IN_STOCK,
                VehicleStockStatus.RESERVED,
                VehicleStockStatus.IN_PREP,
              ],
            },
          }),
        }),
      );
    });

    it('commits a same-site lot move when no received stock purchase exists', async () => {
      prisma.vehicle.findFirst
        .mockResolvedValueOnce({
          id: 'vehicle-1',
          inventory_role: VehicleInventoryRole.NEW,
          stock_status: VehicleStockStatus.IN_STOCK,
          location_id: 'lot-current',
          location: { id: 'lot-current', site_id: 'site-1' },
        })
        .mockResolvedValueOnce({
          id: 'vehicle-1',
          ledger_entries: [],
          sales: [],
        });
      prisma.storageLocation.findFirst.mockResolvedValue({ id: 'lot-next' });
      prisma.vehiclePurchase.findFirst.mockResolvedValue(null);
      prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

      await service.patch('vehicle-1', {
        location_id: 'lot-next',
        expectedLocationId: 'lot-current',
      });

      expect(prisma.vehicle.updateMany).toHaveBeenCalled();
      expect(prisma.vehicleListing.findFirst).not.toHaveBeenCalled();
    });

    it('rejects a null vehicle lot update', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: 'vehicle-1',
        inventory_role: VehicleInventoryRole.USED,
        stock_status: VehicleStockStatus.IN_STOCK,
        location_id: 'lot-current',
        location: { id: 'lot-current', site_id: 'site-1' },
      });

      await expect(
        service.patch('vehicle-1', { location_id: null }),
      ).rejects.toThrow('must have a vehicle lot');
      expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    });

    it('does not patch a dealer vehicle outside the active site', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(null);

      await expect(
        service.patch('vehicle-1', { mileage: 10 }),
      ).rejects.toBeDefined();
      expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when vehicle does not exist', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(null);

      await expect(service.patch('missing', {})).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ConflictException when vehicle is not USED', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: 'v-1',
        inventory_role: VehicleInventoryRole.CUSTOMER,
      });

      await expect(service.patch('v-1', {})).rejects.toThrow(ConflictException);
    });

    it('updates vehicle and returns detail on success', async () => {
      prisma.vehicle.findFirst
        .mockResolvedValueOnce({
          id: 'v-1',
          inventory_role: VehicleInventoryRole.USED,
          stock_status: VehicleStockStatus.IN_STOCK,
        })
        .mockResolvedValueOnce({
          id: 'v-1',
          inventory_role: VehicleInventoryRole.USED,
          stock_status: VehicleStockStatus.RESERVED,
          ledger_entries: [],
          sales: [],
        });
      prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.patch('v-1', {
        color: 'Red',
        reserved_for_customer_id: 'cust-1',
      });

      expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'v-1',
          tenant_id: tenantId,
          inventory_role: { in: [...DEALER_INVENTORY_ROLES] },
          reserved_for_customer_id: null,
          stock_status: {
            in: [VehicleStockStatus.IN_STOCK, VehicleStockStatus.RESERVED],
          },
        },
        data: expect.objectContaining({
          color: 'Red',
          reserved_for_customer_id: 'cust-1',
          stock_status: VehicleStockStatus.RESERVED,
        }),
      });
      expect(result).toBeDefined();
    });

    it('throws ConflictException when concurrent update fails', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({
        id: 'v-1',
        inventory_role: VehicleInventoryRole.USED,
        stock_status: VehicleStockStatus.IN_STOCK,
      });
      prisma.vehicle.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.patch('v-1', { color: 'Blue' })).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('accent-free search of purchase drafts (AUT-3591)', () => {
    it('compares with the names stored on the drafts of this tenant and site', async () => {
      prisma.vehiclePurchase.count.mockResolvedValue(1);
      prisma.vehiclePurchase.findMany
        .mockResolvedValueOnce([{ make: 'Škoda', model: 'Fabia', color: null }])
        .mockResolvedValue([]);

      await service.list({ search: 'Skoda', stock_status: 'PURCHASE_DRAFT' });

      const [[values], [page]] = prisma.vehiclePurchase.findMany.mock.calls;
      expect(values.where).toEqual({
        tenant_id: tenantId,
        site_id: 'site-1',
        status: VehiclePurchaseStatus.DRAFT,
        // AUT-3586: invoiced trade-ins still to be booked in are searched too.
        AND: [
          {
            OR: [
              { acquisition_kind: 'DIRECT' },
              expect.objectContaining({ acquisition_kind: 'TRADE_IN' }),
            ],
          },
        ],
      });
      expect(page.where.OR.at(-1).AND[0].OR).toContainEqual({
        make: { in: ['Škoda'] },
      });
      expect(prisma.vehicle.findMany).not.toHaveBeenCalled();
    });
  });

  describe('standalone helpers', () => {
    it('buildVehicleListWhere builds correct filters with search and status', () => {
      const { vehicleWhere, draftWhere } = buildVehicleListWhere(
        'tenant-1',
        'site-1',
        VehicleStockStatus.IN_STOCK,
        'query',
      );

      expect(vehicleWhere.tenant_id).toBe('tenant-1');
      expect(vehicleWhere.site_id).toBe('site-1');
      expect(vehicleWhere.location).toEqual({ site_id: 'site-1' });
      expect(vehicleWhere.stock_status).toBe(VehicleStockStatus.IN_STOCK);
      expect(vehicleWhere.OR).toBeDefined();
      expect(draftWhere.tenant_id).toBe('tenant-1');
      expect(draftWhere.site_id).toBe('site-1');
      expect(draftWhere.status).toBe(VehiclePurchaseStatus.DRAFT);
      expect(draftWhere.OR).toBeDefined();
    });

    it.each(['E12 5', 'e125', 'E12-5'])(
      'search "%s" matches plate_normalized and compact draft plate, tenant and site scoped',
      (search) => {
        const { vehicleWhere, draftWhere } = buildVehicleListWhere(
          'tenant-1',
          'site-1',
          undefined,
          search,
        );

        expect(vehicleWhere.tenant_id).toBe('tenant-1');
        expect(vehicleWhere.site_id).toBe('site-1');
        expect(vehicleWhere.OR).toContainEqual({
          plate_normalized: { contains: 'E125' },
        });
        expect(draftWhere.tenant_id).toBe('tenant-1');
        expect(draftWhere.OR).toContainEqual({
          plate: {
            contains: search.replace(/[\s-]/g, ''),
            mode: 'insensitive',
          },
        });
      },
    );

    it('the sale-in-progress filter asks for a draft of the tenant at the site, not a stock status', () => {
      const { vehicleWhere } = buildVehicleListWhere(
        'tenant-1',
        'site-1',
        undefined,
        undefined,
        'SALE_DRAFT',
      );
      expect(vehicleWhere.sales).toEqual({
        some: { tenant_id: 'tenant-1', site_id: 'site-1', status: 'DRAFT' },
      });
      expect(vehicleWhere.stock_status).toBeUndefined();
    });

    it('search of only separators adds no empty plate or VIN condition', () => {
      const { vehicleWhere } = buildVehicleListWhere(
        't',
        's',
        undefined,
        ' - ',
      );
      expect(JSON.stringify(vehicleWhere.OR)).not.toContain('plate_normalized');
    });

    it('buildVehicleListWhere finds stock vehicles by every word of the reserving customer name, drafts only by vehicle fields', () => {
      const { vehicleWhere, draftWhere } = buildVehicleListWhere(
        'tenant-1',
        'site-1',
        undefined,
        'Eva Huber',
      );
      const term = (value: string) => ({
        OR: [
          { first_name: { contains: value, mode: 'insensitive' } },
          { last_name: { contains: value, mode: 'insensitive' } },
          { company_name: { contains: value, mode: 'insensitive' } },
        ],
      });
      expect(vehicleWhere.OR).toContainEqual({
        AND: ['Eva', 'Huber'].map((word) => ({
          OR: expect.arrayContaining([{ reserved_for_customer: term(word) }]),
        })),
      });
      expect(JSON.stringify(draftWhere.OR)).not.toContain('reserved_for');
    });

    it('buildVehicleListWhere lists trade-in drafts only once their sale is invoiced or credited (AUT-3586)', () => {
      const { draftWhere } = buildVehicleListWhere('tenant-1', 'site-1');
      expect(draftWhere.AND).toEqual([
        {
          OR: [
            { acquisition_kind: 'DIRECT' },
            {
              acquisition_kind: 'TRADE_IN',
              trade_in_sales: {
                some: {
                  tenant_id: 'tenant-1',
                  status: { in: ['INVOICED', 'REVERSED'] },
                },
              },
            },
          ],
        },
      ]);
    });

    it('mapDraftVehiclePurchase flags an open trade-in and no other draft (AUT-3586)', () => {
      const draft = (acquisition_kind: string) =>
        mapDraftVehiclePurchase({ acquisition_kind } as any);
      expect(draft('TRADE_IN')).toMatchObject({ trade_in_pending: true });
      expect(draft('DIRECT')).not.toHaveProperty('trade_in_pending');
    });

    it('mapDraftVehiclePurchase maps all fields correctly', () => {
      const purchase = {
        id: 'p-1',
        purchase_number: 'VP-7',
        createdAt: new Date('2025-12-01'),
        make: 'VW',
        model: 'Golf',
        year: 2021,
        vin: 'WVW123',
        plate: 'ZG-5555',
        color: 'Grey',
        mileage: 30000,
        inventory_role: VehicleInventoryRole.USED,
        updatedAt: new Date('2026-01-01'),
      };

      const mapped = mapDraftVehiclePurchase(purchase as any);
      expect(mapped).toEqual({
        id: 'p-1',
        draft_purchase_id: 'p-1',
        purchase_number: 'VP-7',
        created_at: purchase.createdAt,
        make: 'VW',
        model: 'Golf',
        year: 2021,
        vin: 'WVW123',
        plate: 'ZG-5555',
        color: 'Grey',
        stock_status: 'PURCHASE_DRAFT',
        inventory_role: VehicleInventoryRole.USED,
        mileage: 30000,
        location: null,
        reserved_for_customer: null,
        stock_received_at: null,
        listing_price_gross_eur: null,
        open_notice_count: 0,
        updatedAt: purchase.updatedAt,
      });
    });

    it('mapStockVehicle strips identity resolution state and sets draft_purchase_id to null', () => {
      const vehicle = {
        id: 'v-1',
        make: 'VW',
        identity_resolution_generation: 'gen-1',
        identity_resolution_token: 'tok-1',
        listings: [{ price_gross_eur: '24990.00' }],
        media: [{ id: 'photo-cover' }],
        _count: { notices: 2 },
      };

      const mapped = mapStockVehicle(vehicle as any);
      expect(mapped).toEqual({
        id: 'v-1',
        make: 'VW',
        listing_price_gross_eur: '24990.00',
        cover_photo_id: 'photo-cover',
        draft_purchase_id: null,
        purchase_number: null,
        created_at: null,
        open_notice_count: 2,
      });
    });

    it('validatePatchTransitions validates used role and existence', () => {
      expect(() => validatePatchTransitions(null, 'v-1')).toThrow(
        NotFoundException,
      );
      expect(() =>
        validatePatchTransitions(
          {
            inventory_role: VehicleInventoryRole.CUSTOMER,
            stock_status: VehicleStockStatus.IN_STOCK,
          },
          'v-1',
        ),
      ).toThrow(ConflictException);
      expect(() =>
        validatePatchTransitions(
          {
            inventory_role: VehicleInventoryRole.USED,
            stock_status: VehicleStockStatus.IN_STOCK,
          },
          'v-1',
        ),
      ).not.toThrow();
    });

    it('buildPatchUpdateData transitions RESERVED to IN_STOCK when unreserving', () => {
      const result = buildPatchUpdateData(
        'v-1',
        't-1',
        { stock_status: VehicleStockStatus.RESERVED },
        { reserved_for_customer_id: null },
      );

      expect(result.data.reserved_for_customer_id).toBeNull();
      expect(result.data.stock_status).toBe(VehicleStockStatus.IN_STOCK);
      expect(result.where.stock_status).toBe(VehicleStockStatus.RESERVED);
    });
    describe('reservation details (AUT-1703)', () => {
      beforeEach(() => {
        prisma.customer.findFirst.mockResolvedValue({
          id: 'cust-1',
          first_name: 'Susi',
          last_name: 'Sorglos',
          company_name: null,
        });
        prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
      });

      const dayFromNow = (days: number) =>
        new Date(Date.now() + days * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);

      it('refuses a validity before today and writes nothing (AUT-3596)', async () => {
        prisma.vehicle.findFirst.mockResolvedValue({
          id: 'v-1',
          inventory_role: VehicleInventoryRole.USED,
          stock_status: VehicleStockStatus.IN_STOCK,
          reserved_for_customer_id: null,
        });

        await expect(
          service.patch('v-1', {
            reserved_for_customer_id: 'cust-1',
            reserved_until: dayFromNow(-2),
          }),
        ).rejects.toMatchObject({
          response: { code: 'RESERVATION_UNTIL_IN_PAST' },
        });
        expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
      });

      it('stores validity, note, deposit and creator and journals the reservation', async () => {
        const until = dayFromNow(30);
        prisma.vehicle.findFirst
          .mockResolvedValueOnce({
            id: 'v-1',
            inventory_role: VehicleInventoryRole.USED,
            stock_status: VehicleStockStatus.IN_STOCK,
            reserved_for_customer_id: null,
          })
          .mockResolvedValueOnce({
            id: 'v-1',
            inventory_role: VehicleInventoryRole.USED,
            stock_status: VehicleStockStatus.RESERVED,
            ledger_entries: [],
            sales: [],
          });

        await service.patch('v-1', {
          reserved_for_customer_id: 'cust-1',
          reserved_until: until,
          reservation_note: ' Finanzierung in Prüfung ',
          reservation_deposit: 500,
          reservation_deposit_method: 'BANK_TRANSFER',
        });

        expect(prisma.vehicleDeposit.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            customer_id: 'cust-1',
            vehicle_id: 'v-1',
            method: 'BANK_TRANSFER',
            received_by_user_id: 'user-1',
          }),
        });

        expect(prisma.vehicle.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              reserved_for_customer_id: 'cust-1',
              reserved_until: new Date(`${until}T00:00:00.000Z`),
              reservation_note: 'Finanzierung in Prüfung',
              reservation_deposit: 500,
              reserved_by_user_id: 'user-1',
              reserved_at: expect.any(Date),
            }),
          }),
        );
        expect(audit.recordTenantMutation).toHaveBeenCalledWith(
          expect.objectContaining({
            entityType: 'VehicleReservation',
            entityId: 'v-1',
            actorUserId: 'user-1',
            diff: { event: 'RESERVED', note_changed: true },
            after: {
              customer_id: 'cust-1',
              reserved_until: until,
              note: '[OMITTED]',
              deposit: '500.00',
            },
          }),
          expect.anything(),
        );
        const journal = JSON.stringify(
          audit.recordTenantMutation.mock.calls[0][0],
        );
        expect(journal).not.toContain('Susi');
        expect(journal).not.toContain('Finanzierung');
      });

      it('journals a change of customer with the previous reservation', async () => {
        prisma.vehicle.findFirst
          .mockResolvedValueOnce({
            id: 'v-1',
            inventory_role: VehicleInventoryRole.USED,
            stock_status: VehicleStockStatus.RESERVED,
            reserved_for_customer_id: 'cust-0',
            reserved_for_customer: {
              first_name: 'Max',
              last_name: 'Muster',
              company_name: null,
            },
          })
          .mockResolvedValueOnce({
            id: 'v-1',
            inventory_role: VehicleInventoryRole.USED,
            ledger_entries: [],
            sales: [],
          });

        await service.patch('v-1', { reserved_for_customer_id: 'cust-1' });

        expect(audit.recordTenantMutation).toHaveBeenCalledWith(
          expect.objectContaining({
            diff: { event: 'RESERVATION_CHANGED', note_changed: false },
            before: expect.objectContaining({ customer_id: 'cust-0' }),
            after: expect.objectContaining({ customer_id: 'cust-1' }),
          }),
          expect.anything(),
        );
        const journal = JSON.stringify(
          audit.recordTenantMutation.mock.calls[0][0],
        );
        expect(journal).not.toContain('Max');
        expect(journal).not.toContain('Susi');
      });

      it('clears all reservation columns and journals the release', async () => {
        prisma.vehicle.findFirst
          .mockResolvedValueOnce({
            id: 'v-1',
            inventory_role: VehicleInventoryRole.USED,
            stock_status: VehicleStockStatus.RESERVED,
            reserved_for_customer_id: 'cust-1',
            reserved_until: new Date('2026-12-12T00:00:00.000Z'),
          })
          .mockResolvedValueOnce({
            id: 'v-1',
            inventory_role: VehicleInventoryRole.USED,
            ledger_entries: [],
            sales: [],
          });

        await service.patch('v-1', { reserved_for_customer_id: null });

        expect(prisma.vehicle.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              reserved_for_customer_id: null,
              reserved_until: null,
              reservation_note: null,
              reservation_deposit: null,
              reserved_by_user_id: null,
              stock_status: VehicleStockStatus.IN_STOCK,
            }),
          }),
        );
        expect(audit.recordTenantMutation).toHaveBeenCalledWith(
          expect.objectContaining({
            diff: { event: 'RESERVATION_RELEASED', note_changed: false },
          }),
          expect.anything(),
        );
      });

      it('does not journal a patch that leaves the reservation alone', async () => {
        prisma.vehicle.findFirst.mockResolvedValue({
          id: 'v-1',
          inventory_role: VehicleInventoryRole.USED,
          stock_status: VehicleStockStatus.IN_STOCK,
          ledger_entries: [],
          sales: [],
        });

        await service.patch('v-1', { color: 'Blue' });

        expect(audit.recordTenantMutation).not.toHaveBeenCalled();
      });
    });

    describe('expired reservation filter', () => {
      beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-12-09T23:30:00.000Z'));
      });
      afterEach(() => {
        jest.useRealTimers();
      });

      it('lists RESERVED vehicles whose validity day is before today in Vienna', async () => {
        prisma.vehicle.count.mockResolvedValue(0);
        prisma.vehicle.findMany.mockResolvedValue([]);

        await service.list({ stock_status: 'RESERVATION_EXPIRED' });

        expect(prisma.vehicle.count).toHaveBeenCalledWith({
          where: expect.objectContaining({
            tenant_id: tenantId,
            stock_status: VehicleStockStatus.RESERVED,
            reserved_until: { lt: new Date('2026-12-10T00:00:00.000Z') },
          }),
        });
        expect(prisma.vehiclePurchase.count).not.toHaveBeenCalled();
      });
    });
  });
});
