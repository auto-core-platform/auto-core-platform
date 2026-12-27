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

/**
 * Brand master name per normalised make name or alias, for writing a recognised
 * make under its own name ("VW" becomes "Volkswagen"). Same precedence as above.
 */
export async function loadVehicleMakeNames(
  db: PrismaService | Prisma.TransactionClient,
  tenantId: string,
): Promise<Map<string, string>> {
  const [brands, aliases] = await Promise.all([
    db.brand.findMany({
      where: { tenant_id: tenantId, isVehicleMake: true },
      orderBy: { id: 'desc' },
      select: { id: true, name: true, normalized_name: true },
    }),
    db.vehicleMakeAlias.findMany({
      where: { tenant_id: tenantId, brand: { isVehicleMake: true } },
      orderBy: { brand_id: 'desc' },
      select: { alias_normalized: true, brand_id: true },
    }),
  ]);
  // Later entries win: descending order leaves the lowest id, aliases beat names.
  const names = new Map(brands.map((b) => [b.normalized_name, b.name]));
  const nameById = new Map(brands.map((b) => [b.id, b.name]));
  for (const alias of aliases) {
    const name = nameById.get(alias.brand_id);
    if (name) {
      names.set(alias.alias_normalized, name);
    }
  }
  return names;
}

/** Comparison key of a make: every spelling of a brand (name or alias) gives the same one. */
export type VehicleMakeKey = (make: string) => string;

export async function loadVehicleMakeKey(
  db: PrismaService | Prisma.TransactionClient,
  tenantId: string,
): Promise<VehicleMakeKey> {
  const names = await loadVehicleMakeNames(db, tenantId);
  return (make) => {
    const normalized = normalizeVehicleMakeAlias(make);
    const name = names.get(normalized);
    return name ? normalizeVehicleMakeAlias(name) : normalized;
  };
}
