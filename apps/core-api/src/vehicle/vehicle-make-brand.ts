import type { Prisma } from '@prisma/client';
import { normalizeVehicleMakeAlias } from '../catalog/vehicle-make-alias.util.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * AUT-2148: resolves a free-text vehicle make to the tenant's vehicle-make brand.
 * An alias wins over a brand name (same precedence as the identity resolver); unknown makes give null.
 */
export async function resolveVehicleMakeBrandId(
  db: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  make: string,
): Promise<number | null> {
  const normalized = normalizeVehicleMakeAlias(make);
  if (normalized === '') {
    return null;
  }
  const alias = await db.vehicleMakeAlias.findFirst({
    where: {
      tenant_id: tenantId,
      alias_normalized: normalized,
      brand: { tenant_id: tenantId, isVehicleMake: true },
    },
    orderBy: { brand_id: 'asc' },
    select: { brand_id: true },
  });
  if (alias) {
    return alias.brand_id;
  }
  const brand = await db.brand.findFirst({
    where: {
      tenant_id: tenantId,
      isVehicleMake: true,
      normalized_name: normalized,
    },
    orderBy: { id: 'asc' },
    select: { id: true },
  });
  return brand?.id ?? null;
}
