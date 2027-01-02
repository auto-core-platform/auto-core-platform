import { describe, expect, it, vi, type Mock } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LocationService } from './location.service.js';

describe('LocationService', () => {
  it('lists only locations owned by the active site', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const groupBy = vi.fn().mockResolvedValue([]);
    const service = new LocationService(
      {
        storageLocation: { findMany },
        inventoryStock: { groupBy },
      } as never,
      {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      } as never,
      {
        getSiteId: vi.fn().mockResolvedValue('site-wien'),
      } as never,
    );

    await service.findAll();

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          site_id: 'site-wien',
          is_system: false,
          deletedAt: null,
          is_active: true,
        },
      }),
    );
  });

  it('lists inactive locations too when the settings page asks for them', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const groupBy = vi.fn().mockResolvedValue([]);
    const service = new LocationService(
      { storageLocation: { findMany }, inventoryStock: { groupBy } } as never,
      { getTenantId: vi.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: vi.fn().mockResolvedValue('site-wien') } as never,
    );

    await service.findAll(true);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          site_id: 'site-wien',
          is_system: false,
          deletedAt: null,
        },
      }),
    );
  });

  it('reports countable positions only for bins with stock on hand above 0', async () => {
    const rows = [
      { id: 'emptied', _count: { children: 0, stocks: 2 } },
      { id: 'full', _count: { children: 0, stocks: 1 } },
    ];
    const groupBy = vi
      .fn()
      .mockResolvedValue([{ location_id: 'full', _count: { _all: 1 } }]);
    const service = new LocationService(
      {
        storageLocation: { findMany: vi.fn().mockResolvedValue(rows) },
        inventoryStock: { groupBy },
      } as never,
      { getTenantId: vi.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: vi.fn().mockResolvedValue('site-wien') } as never,
    );

    const result = await service.findAll();

    expect(
      result.map((l) => [l.id, l._count.stocks, l._count.countableStocks]),
    ).toEqual([
      ['emptied', 2, 0],
      ['full', 1, 1],
    ]);
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          quantity_on_hand: { gt: 0 },
          tenant_id: 'tenant-1',
          site_id: 'site-wien',
        }),
      }),
    );
  });

  it('rejects deletion after a concurrent transfer freezes the destination bin', async () => {
    const destinationLocationId = 'destination-bin';
    const location = {
      id: destinationLocationId,
      is_system: false,
      _count: { children: 0, stocks: 0 },
    };
    const outstandingDestinationLine = {
      source_location_id: 'source-bin',
      dest_location_id: destinationLocationId,
      approved_qty: new Prisma.Decimal(5),
      shipped_qty: new Prisma.Decimal(5),
      received_qty: new Prisma.Decimal(2),
      returned_qty: new Prisma.Decimal(1),
      missing_qty: new Prisma.Decimal('0'),
      lost_qty: new Prisma.Decimal('0'),
      returning_qty: new Prisma.Decimal(0),
    };
    let concurrentTransferCommitted = false;
    const waitForActiveSiteLock = vi
      .fn()
      .mockImplementation(
        (
          query: TemplateStringsArray,
          queryTenantId: string,
          querySiteId: string,
        ) => {
          const statement = query.join(' ');
          if (
            statement.includes('FROM "sites"') &&
            statement.includes('FOR UPDATE') &&
            queryTenantId === 'tenant-1' &&
            querySiteId === 'site-wien'
          ) {
            concurrentTransferCommitted = true;
          }
          return Promise.resolve([]);
        },
      );
    const findTransactionTransferLines = vi.fn().mockImplementation(
      (query: {
        where: {
          OR?: Array<{
            to_site_id?: string;
            dest_location_id?: string;
          }>;
        };
      }) => {
        const queriesActiveDestinationSite = query.where.OR?.some(
          (clause) =>
            clause.to_site_id === 'site-wien' &&
            clause.dest_location_id === destinationLocationId,
        );

        return Promise.resolve(
          concurrentTransferCommitted && queriesActiveDestinationSite
            ? [outstandingDestinationLine]
            : [],
        );
      },
    );
    const buildLocationClient = (findTransferLines: Mock) => ({
      storageLocation: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(location)
          .mockResolvedValueOnce(location),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      vehicle: { count: vi.fn().mockResolvedValue(0) },
      stockTransferLine: { findMany: findTransferLines },
    });
    const transactionClient = {
      ...buildLocationClient(findTransactionTransferLines),
      $queryRaw: waitForActiveSiteLock,
    };
    const prisma = {
      ...buildLocationClient(vi.fn().mockResolvedValue([])),
      $transaction: vi.fn(
        (callback: (tx: typeof transactionClient) => unknown) =>
          callback(transactionClient),
      ),
    };
    const service = new LocationService(
      prisma as never,
      {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      } as never,
      {
        getSiteId: vi.fn().mockResolvedValue('site-wien'),
      } as never,
    );

    await expect(service.remove(destinationLocationId)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
