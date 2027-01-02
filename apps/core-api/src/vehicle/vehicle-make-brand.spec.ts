import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  loadVehicleMakeNames,
  resolveVehicleMakeBrandId,
} from './vehicle-make-brand.js';

describe('resolveVehicleMakeBrandId', () => {
  const tenantId = 'tenant-1';
  let db: {
    vehicleMakeAlias: { findFirst: Mock };
    brand: { findFirst: Mock };
  };
  const resolve = (make: string) =>
    resolveVehicleMakeBrandId(db as unknown as PrismaService, tenantId, make);

  beforeEach(() => {
    db = {
      vehicleMakeAlias: { findFirst: vi.fn().mockResolvedValue(null) },
      brand: { findFirst: vi.fn().mockResolvedValue(null) },
    };
  });

  it('prefers the alias over a brand name and scopes both lookups to the tenant', async () => {
    db.vehicleMakeAlias.findFirst.mockResolvedValue({ brand_id: 6 });

    await expect(resolve('Škoda')).resolves.toBe(6);
    expect(db.vehicleMakeAlias.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: tenantId,
          alias_normalized: 'SKODA',
          brand: { tenant_id: tenantId, isVehicleMake: true },
        },
      }),
    );
    expect(db.brand.findFirst).not.toHaveBeenCalled();
  });

  it('falls back to the vehicle-make brand name of the tenant', async () => {
    db.brand.findFirst.mockResolvedValue({ id: 2 });

    await expect(resolve('cupra')).resolves.toBe(2);
    expect(db.brand.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: tenantId,
          isVehicleMake: true,
          normalized_name: 'CUPRA',
        },
      }),
    );
  });

  it('returns null for unknown or empty makes without querying', async () => {
    await expect(resolve('Unbekannt')).resolves.toBeNull();
    db.brand.findFirst.mockClear();
    await expect(resolve(' - ')).resolves.toBeNull();
    expect(db.brand.findFirst).not.toHaveBeenCalled();
  });
});

describe('loadVehicleMakeNames', () => {
  it('maps brand names and aliases to the tenant brand name', async () => {
    const db = {
      brand: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 1, name: 'Volkswagen', normalized_name: 'VOLKSWAGEN' },
          ]),
      },
      vehicleMakeAlias: {
        findMany: vi.fn().mockResolvedValue([
          { alias_normalized: 'VW', brand_id: 1 },
          { alias_normalized: 'ORPHAN', brand_id: 9 },
        ]),
      },
    };

    const names = await loadVehicleMakeNames(
      db as unknown as PrismaService,
      'tenant-1',
    );

    expect([...names]).toEqual([
      ['VOLKSWAGEN', 'Volkswagen'],
      ['VW', 'Volkswagen'],
    ]);
    expect(db.brand.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', isVehicleMake: true },
      }),
    );
  });
});
