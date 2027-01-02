import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  assertCanDeleteLocationBasic,
  assertNoOutstandingStockTransfers,
  assertNoParkedDealerVehicles,
  hasOutstandingTransferQty,
  softDeleteStorageLocation,
} from './location-deletion.helpers.js';

describe('location-deletion.helpers', () => {
  describe('assertCanDeleteLocationBasic', () => {
    it('throws ConflictException if location is a system location', () => {
      expect(() =>
        assertCanDeleteLocationBasic({
          is_system: true,
          _count: { children: 0, stocks: 0 },
        }),
      ).toThrow(new ConflictException('System locations cannot be deleted'));
    });

    it('throws BadRequestException if location has children', () => {
      expect(() =>
        assertCanDeleteLocationBasic({
          is_system: false,
          _count: { children: 2, stocks: 0 },
        }),
      ).toThrow(
        new BadRequestException({
          code: 'LOCATION_HAS_CHILDREN',
          message:
            'Cannot delete location with children. Delete children first.',
        }),
      );
    });

    it('throws BadRequestException if location contains stock', () => {
      expect(() =>
        assertCanDeleteLocationBasic({
          is_system: false,
          _count: { children: 0, stocks: 5 },
        }),
      ).toThrow(
        new BadRequestException({
          code: 'LOCATION_HAS_STOCK',
          message: 'Cannot delete location containing stock.',
          stockCount: '5',
        }),
      );
    });

    it('passes if location is non-system and has no children or stocks', () => {
      expect(() =>
        assertCanDeleteLocationBasic({
          is_system: false,
          _count: { children: 0, stocks: 0 },
        }),
      ).not.toThrow();
    });
  });

  describe('assertNoParkedDealerVehicles', () => {
    it('throws ConflictException if dealer parked vehicles exist in lot', async () => {
      const tx = {
        vehicle: {
          count: vi.fn().mockResolvedValue(3),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        assertNoParkedDealerVehicles(tx, 'tenant-1', 'loc-1'),
      ).rejects.toThrow(
        new ConflictException(
          'Cannot delete or disable a lot with parked dealer vehicles. Move or sell the vehicles first.',
        ),
      );

      expect(tx.vehicle.count).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          location_id: 'loc-1',
          inventory_role: { in: ['USED', 'NEW', 'DEMO'] },
          stock_status: { in: ['IN_STOCK', 'RESERVED', 'IN_PREP'] },
        },
      });
    });

    it('passes if count is 0', async () => {
      const tx = {
        vehicle: {
          count: vi.fn().mockResolvedValue(0),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        assertNoParkedDealerVehicles(tx, 'tenant-1', 'loc-1'),
      ).resolves.toBeUndefined();
    });
  });

  describe('hasOutstandingTransferQty', () => {
    it('returns true if source location has approved_qty > 0', () => {
      const lines = [
        {
          source_location_id: 'loc-source',
          dest_location_id: 'loc-other',
          approved_qty: new Prisma.Decimal(2),
          shipped_qty: new Prisma.Decimal(0),
          received_qty: new Prisma.Decimal(0),
          returned_qty: new Prisma.Decimal(0),
          missing_qty: new Prisma.Decimal('0'),
          lost_qty: new Prisma.Decimal('0'),
          returning_qty: new Prisma.Decimal(0),
        },
      ];
      expect(hasOutstandingTransferQty(lines, 'loc-source')).toBe(true);
    });

    it('returns true if source location has outstanding shipped qty', () => {
      const lines = [
        {
          source_location_id: 'loc-source',
          dest_location_id: 'loc-other',
          approved_qty: new Prisma.Decimal(0),
          shipped_qty: new Prisma.Decimal(5),
          received_qty: new Prisma.Decimal(2),
          returned_qty: new Prisma.Decimal(1),
          missing_qty: new Prisma.Decimal('0'),
          lost_qty: new Prisma.Decimal('0'),
          returning_qty: new Prisma.Decimal(0),
        },
      ];
      // outstanding = 5 - (2 + 1) = 2 > 0
      expect(hasOutstandingTransferQty(lines, 'loc-source')).toBe(true);
    });

    it('returns true if destination location has outstanding qty', () => {
      const lines = [
        {
          source_location_id: 'loc-source',
          dest_location_id: 'loc-dest',
          approved_qty: new Prisma.Decimal(0),
          shipped_qty: new Prisma.Decimal(10),
          received_qty: new Prisma.Decimal(7),
          returned_qty: new Prisma.Decimal(0),
          missing_qty: new Prisma.Decimal('0'),
          lost_qty: new Prisma.Decimal('0'),
          returning_qty: new Prisma.Decimal(0),
        },
      ];
      expect(hasOutstandingTransferQty(lines, 'loc-dest')).toBe(true);
    });

    it('returns false if destination location has 0 outstanding (all received/returned)', () => {
      const lines = [
        {
          source_location_id: 'loc-source',
          dest_location_id: 'loc-dest',
          approved_qty: new Prisma.Decimal(0),
          shipped_qty: new Prisma.Decimal(10),
          received_qty: new Prisma.Decimal(8),
          returned_qty: new Prisma.Decimal(2),
          missing_qty: new Prisma.Decimal('0'),
          lost_qty: new Prisma.Decimal('0'),
          returning_qty: new Prisma.Decimal(0),
        },
      ];
      expect(hasOutstandingTransferQty(lines, 'loc-dest')).toBe(false);
    });

    it('returns false for the destination bin when the rest is on its way back (AUT-3543)', () => {
      const lines = [
        {
          source_location_id: 'loc-source',
          dest_location_id: 'loc-dest',
          approved_qty: new Prisma.Decimal(0),
          shipped_qty: new Prisma.Decimal(10),
          received_qty: new Prisma.Decimal(8),
          returned_qty: new Prisma.Decimal(0),
          returning_qty: new Prisma.Decimal(2),
          missing_qty: new Prisma.Decimal(0),
          lost_qty: new Prisma.Decimal(0),
        },
      ];
      expect(hasOutstandingTransferQty(lines, 'loc-dest')).toBe(false);
    });

    it('returns false if location is unrelated or has zero outstanding', () => {
      const lines = [
        {
          source_location_id: 'loc-other-1',
          dest_location_id: 'loc-other-2',
          approved_qty: new Prisma.Decimal(5),
          shipped_qty: new Prisma.Decimal(5),
          received_qty: new Prisma.Decimal(0),
          returned_qty: new Prisma.Decimal(0),
          missing_qty: new Prisma.Decimal('0'),
          lost_qty: new Prisma.Decimal('0'),
          returning_qty: new Prisma.Decimal(0),
        },
      ];
      expect(hasOutstandingTransferQty(lines, 'loc-target')).toBe(false);
    });
  });

  describe('assertNoOutstandingStockTransfers', () => {
    it('queries open transfers for tenant and site and throws ConflictException if outstanding qty exists', async () => {
      const tx = {
        stockTransferLine: {
          findMany: vi.fn().mockResolvedValue([
            {
              source_location_id: 'loc-1',
              dest_location_id: 'loc-2',
              approved_qty: new Prisma.Decimal(1),
              shipped_qty: new Prisma.Decimal(0),
              received_qty: new Prisma.Decimal(0),
              returned_qty: new Prisma.Decimal(0),
              missing_qty: new Prisma.Decimal('0'),
              lost_qty: new Prisma.Decimal('0'),
              returning_qty: new Prisma.Decimal(0),
            },
          ]),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        assertNoOutstandingStockTransfers(tx, 'tenant-1', 'site-1', 'loc-1'),
      ).rejects.toThrow(
        new ConflictException(
          'Cannot delete or disable a location referenced by a stock transfer with outstanding quantity.',
        ),
      );

      expect(tx.stockTransferLine.findMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          transfer: { status: { in: ['REQUESTED', 'APPROVED', 'SHIPPED'] } },
          OR: [
            { from_site_id: 'site-1', source_location_id: 'loc-1' },
            {
              from_site_id: 'site-1',
              source_bins: { array_contains: [{ locationId: 'loc-1' }] },
            },
            { to_site_id: 'site-1', dest_location_id: 'loc-1' },
          ],
        },
        select: {
          source_location_id: true,
          source_bins: true,
          dest_location_id: true,
          approved_qty: true,
          shipped_qty: true,
          received_qty: true,
          returned_qty: true,
          missing_qty: true,
          lost_qty: true,
          returning_qty: true,
        },
      });
    });

    it('keeps a further bin of a split line while goods are in transit (AUT-3547)', async () => {
      const tx = {
        stockTransferLine: {
          findMany: vi.fn().mockResolvedValue([
            {
              source_location_id: 'loc-0',
              source_bins: [{ locationId: 'loc-1' }],
              dest_location_id: null,
              approved_qty: new Prisma.Decimal(5),
              shipped_qty: new Prisma.Decimal(5),
              received_qty: new Prisma.Decimal(0),
              returned_qty: new Prisma.Decimal(0),
              returning_qty: new Prisma.Decimal(0),
              missing_qty: new Prisma.Decimal(0),
              lost_qty: new Prisma.Decimal(0),
            },
          ]),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        assertNoOutstandingStockTransfers(tx, 'tenant-1', 'site-1', 'loc-1'),
      ).rejects.toThrow('outstanding quantity');
    });

    it('resolves if no lines have outstanding quantity', async () => {
      const tx = {
        stockTransferLine: {
          findMany: vi.fn().mockResolvedValue([]),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        assertNoOutstandingStockTransfers(tx, 'tenant-1', 'site-1', 'loc-1'),
      ).resolves.toBeUndefined();
    });
  });

  describe('softDeleteStorageLocation (AUT-2555)', () => {
    it('answers 404 for an already deleted location and keeps deletedAt', async () => {
      const tx = {
        storageLocation: {
          findFirst: vi.fn().mockResolvedValue(null),
          updateMany: vi.fn(),
        },
      };
      await expect(
        softDeleteStorageLocation(
          tx as never,
          'loc-1',
          { tenantId: 't-1', siteId: 's-1' },
          {},
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.storageLocation.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ deletedAt: null }),
        }),
      );
      expect(tx.storageLocation.updateMany).not.toHaveBeenCalled();
    });
  });
});
