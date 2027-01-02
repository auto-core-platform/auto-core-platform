import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { UnprocessableEntityException } from '@nestjs/common';
import { VehicleInventoryRole, VehicleStockStatus } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { VehicleStockMoveService } from './vehicle-stock-move.service.js';

describe('VehicleStockMoveService', () => {
  type TestPrisma = {
    vehicle: { findFirst: Mock };
    $transaction: Mock;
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
    $queryRaw: Mock;
    workshopOrder: { findFirst: Mock };
    vehicleSale: { findMany: Mock; updateMany: Mock };
    vehicle: { updateMany: Mock };
  };
  const move = (extra: { moveDraftSales?: boolean } = {}) =>
    service.moveAcrossSites(vehicleId, {
      toSiteId: targetSiteId,
      toLocationId: targetLocationId,
      expectedLocationId: currentLocationId,
      ...extra,
    });
  let tenantContext: { getTenantId: Mock };
  let siteContext: { listAuthorizedSiteIds: Mock };

  beforeEach(() => {
    const tx = {
      $queryRaw: vi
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
        findMany: vi.fn().mockResolvedValue([
          { id: sourceSiteId, legal_entity_id: 'entity-1' },
          { id: targetSiteId, legal_entity_id: 'entity-1' },
        ]),
      },
      storageLocation: {
        findFirst: vi.fn().mockResolvedValue({ id: targetLocationId }),
      },
      workshopOrder: { findFirst: vi.fn().mockResolvedValue(null) },
      vehicleSale: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      vehicleSaleLine: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      vehicle: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: vi.fn().mockResolvedValue({
          id: vehicleId,
          site_id: targetSiteId,
          location_id: targetLocationId,
        }),
      },
    };
    transactionClient = tx;
    prisma = {
      vehicle: {
        findFirst: vi.fn().mockResolvedValue({
          id: vehicleId,
          site_id: sourceSiteId,
          location: { site_id: sourceSiteId },
        }),
      },
      $transaction: vi.fn((callback: (client: unknown) => unknown) =>
        callback(tx),
      ),
    };
    tenantContext = { getTenantId: vi.fn().mockResolvedValue(tenantId) };
    siteContext = {
      listAuthorizedSiteIds: vi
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
    prisma.$transaction = vi.fn((callback: (client: unknown) => unknown) =>
      callback({
        $queryRaw: vi.fn().mockResolvedValue([
          { id: sourceSiteId, is_active: true },
          { id: targetSiteId, is_active: true },
        ]),
        site: {
          findMany: vi.fn().mockResolvedValue([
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
