import { UnprocessableEntityException } from '@nestjs/common';
import { VehicleInventoryRole, VehicleStockStatus } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { VehicleStockMoveService } from './vehicle-stock-move.service.js';

describe('VehicleStockMoveService', () => {
  type TestPrisma = {
    vehicle: { findFirst: jest.Mock };
    $transaction: jest.Mock;
  };
  const tenantId = 'tenant-1';
  const sourceSiteId = 'site-1';
  const targetSiteId = 'site-2';
  const vehicleId = 'vehicle-1';
  const currentLocationId = 'lot-1';
  const targetLocationId = 'lot-2';
  let service: VehicleStockMoveService;
  let prisma: TestPrisma;
  let transactionClient: {
    $queryRaw: jest.Mock;
    workshopOrder: { findFirst: jest.Mock };
    vehicleSale: { findMany: jest.Mock; updateMany: jest.Mock };
    vehicle: { updateMany: jest.Mock };
  };
  const move = (extra: { moveDraftSales?: boolean } = {}) =>
    service.moveAcrossSites(vehicleId, {
      toSiteId: targetSiteId,
      toLocationId: targetLocationId,
      expectedLocationId: currentLocationId,
      ...extra,
    });
  let tenantContext: { getTenantId: jest.Mock };
  let siteContext: { listAuthorizedSiteIds: jest.Mock };

  beforeEach(() => {
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([
          { id: sourceSiteId, is_active: true },
          { id: targetSiteId, is_active: true },
        ])
        .mockResolvedValueOnce([
          {
            id: vehicleId,
            location_id: currentLocationId,
            site_id: sourceSiteId,
            inventory_role: VehicleInventoryRole.USED,
            stock_status: VehicleStockStatus.IN_STOCK,
          },
        ])
        .mockResolvedValueOnce([]),
      site: {
        findMany: jest.fn().mockResolvedValue([
          { id: sourceSiteId, legal_entity_id: 'entity-1' },
          { id: targetSiteId, legal_entity_id: 'entity-1' },
        ]),
      },
      storageLocation: {
        findFirst: jest.fn().mockResolvedValue({ id: targetLocationId }),
      },
      workshopOrder: { findFirst: jest.fn().mockResolvedValue(null) },
      vehicleSale: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vehicleSaleLine: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      vehicle: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue({
          id: vehicleId,
          site_id: targetSiteId,
          location_id: targetLocationId,
        }),
      },
    };
    transactionClient = tx;
    prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({
          id: vehicleId,
          site_id: sourceSiteId,
          location: { site_id: sourceSiteId },
        }),
      },
      $transaction: jest.fn((callback: (client: unknown) => unknown) =>
        callback(tx),
      ),
    };
    tenantContext = { getTenantId: jest.fn().mockResolvedValue(tenantId) };
    siteContext = {
      listAuthorizedSiteIds: jest
        .fn()
        .mockResolvedValue([sourceSiteId, targetSiteId]),
    };
    service = new VehicleStockMoveService(
      prisma as unknown as PrismaService,
      tenantContext as unknown as TenantContextService,
      siteContext as unknown as SiteContextService,
    );
  });

  it('moves a parked dealer vehicle between authorized sites of one legal entity', async () => {
    await expect(
      service.moveAcrossSites(vehicleId, {
        toSiteId: targetSiteId,
        toLocationId: targetLocationId,
        expectedLocationId: currentLocationId,
      }),
    ).resolves.toEqual(
      expect.objectContaining({ location_id: targetLocationId }),
    );
    expect(transactionClient.$queryRaw).toHaveBeenCalledTimes(3);
  });

  it('rejects a cross-legal-entity vehicle move', async () => {
    prisma.$transaction = jest.fn((callback: (client: unknown) => unknown) =>
      callback({
        $queryRaw: jest.fn().mockResolvedValue([
          { id: sourceSiteId, is_active: true },
          { id: targetSiteId, is_active: true },
        ]),
        site: {
          findMany: jest.fn().mockResolvedValue([
            { id: sourceSiteId, legal_entity_id: 'entity-1' },
            { id: targetSiteId, legal_entity_id: 'entity-2' },
          ]),
        },
      }),
    );

    await expect(
      service.moveAcrossSites(vehicleId, {
        toSiteId: targetSiteId,
        toLocationId: targetLocationId,
        expectedLocationId: currentLocationId,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('refuses a move while a preparation order is open', async () => {
    transactionClient.workshopOrder.findFirst.mockResolvedValue({ id: 'wo-1' });

    await expect(move()).rejects.toMatchObject({
      response: { code: 'VEHICLE_MOVE_PREP_OPEN' },
    });
    expect(transactionClient.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('names an open draft sale until the caller confirms it', async () => {
    transactionClient.vehicleSale.findMany.mockResolvedValue([
      { id: 'sale-1', sale_number: 'VS-1', trade_in_purchase_id: null },
    ]);

    await expect(move()).rejects.toMatchObject({
      response: { code: 'VEHICLE_MOVE_OPEN_SALE_DRAFT', saleNumber: 'VS-1' },
    });
    expect(transactionClient.vehicleSale.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a draft with a trade-in even when confirmed', async () => {
    transactionClient.vehicleSale.findMany.mockResolvedValue([
      { id: 'sale-1', sale_number: 'VS-1', trade_in_purchase_id: 'vp-1' },
    ]);

    await expect(move({ moveDraftSales: true })).rejects.toMatchObject({
      response: { code: 'VEHICLE_MOVE_DRAFT_HAS_TRADE_IN' },
    });
    expect(transactionClient.vehicleSale.updateMany).not.toHaveBeenCalled();
  });
});
