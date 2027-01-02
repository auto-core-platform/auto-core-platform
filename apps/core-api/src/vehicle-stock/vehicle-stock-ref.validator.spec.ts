import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import {
  assertTenantCustomerExists,
  assertTenantStorageLocationExists,
  assertTenantVendorExists,
} from './vehicle-stock-ref.validator.js';

describe('vehicle-stock-ref.validator', () => {
  const tenantId = 'tenant-123';

  describe('assertTenantStorageLocationExists', () => {
    it('succeeds when location exists for tenant', async () => {
      const prisma = {
        storageLocation: {
          findFirst: vi.fn().mockResolvedValue({ id: 'loc-1' }),
        },
      };

      await expect(
        assertTenantStorageLocationExists(
          prisma as any,
          tenantId,
          'site-1',
          'loc-1',
        ),
      ).resolves.toBeUndefined();

      expect(prisma.storageLocation.findFirst).toHaveBeenCalledWith({
        where: { id: 'loc-1', tenant_id: tenantId, site_id: 'site-1' },
        select: { id: true },
      });
    });

    it('throws NotFoundException when location not found for tenant', async () => {
      const prisma = {
        storageLocation: {
          findFirst: vi.fn().mockResolvedValue(null),
        },
      };

      await expect(
        assertTenantStorageLocationExists(
          prisma as any,
          tenantId,
          'site-1',
          'loc-missing',
        ),
      ).rejects.toThrow(
        new NotFoundException({
          code: 'VEHICLE_STOCK_LOCATION_NOT_FOUND',
          message: 'Location loc-missing not found',
        }),
      );
    });
  });

  describe('assertTenantCustomerExists', () => {
    it('succeeds when customer exists for tenant', async () => {
      const prisma = {
        customer: {
          findFirst: vi.fn().mockResolvedValue({ id: 'cust-1' }),
        },
      };

      await expect(
        assertTenantCustomerExists(prisma as any, tenantId, 'cust-1'),
      ).resolves.toBeUndefined();

      expect(prisma.customer.findFirst).toHaveBeenCalledWith({
        where: { id: 'cust-1', tenant_id: tenantId },
        select: { id: true },
      });
    });

    it('throws NotFoundException when customer not found for tenant', async () => {
      const prisma = {
        customer: {
          findFirst: vi.fn().mockResolvedValue(null),
        },
      };

      await expect(
        assertTenantCustomerExists(prisma as any, tenantId, 'cust-missing'),
      ).rejects.toThrow(
        new NotFoundException({
          code: 'CUSTOMER_NOT_FOUND',
          message: 'Customer cust-missing not found',
        }),
      );
    });
  });

  describe('assertTenantVendorExists', () => {
    it('succeeds when vendor exists for tenant', async () => {
      const prisma = {
        vendor: {
          findFirst: vi.fn().mockResolvedValue({ id: 'vend-1' }),
        },
      };

      await expect(
        assertTenantVendorExists(prisma as any, tenantId, 'vend-1'),
      ).resolves.toBeUndefined();

      expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
        where: { id: 'vend-1', tenant_id: tenantId },
        select: { id: true },
      });
    });

    it('throws NotFoundException when vendor not found for tenant', async () => {
      const prisma = {
        vendor: {
          findFirst: vi.fn().mockResolvedValue(null),
        },
      };

      await expect(
        assertTenantVendorExists(prisma as any, tenantId, 'vend-missing'),
      ).rejects.toThrow(
        new NotFoundException({
          code: 'VEHICLE_STOCK_VENDOR_NOT_FOUND',
          message: 'Vendor vend-missing not found',
        }),
      );
    });
  });
});
