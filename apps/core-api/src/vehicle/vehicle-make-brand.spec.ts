import type { PrismaService } from '../prisma/prisma.service.js';
import { resolveVehicleMakeBrandId } from './vehicle-make-brand.js';

describe('resolveVehicleMakeBrandId', () => {
  const tenantId = 'tenant-1';
  let db: {
    vehicleMakeAlias: { findFirst: jest.Mock };
    brand: { findFirst: jest.Mock };
  };
  const resolve = (make: string) =>
    resolveVehicleMakeBrandId(db as unknown as PrismaService, tenantId, make);

  beforeEach(() => {
    db = {
      vehicleMakeAlias: { findFirst: jest.fn().mockResolvedValue(null) },
      brand: { findFirst: jest.fn().mockResolvedValue(null) },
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
