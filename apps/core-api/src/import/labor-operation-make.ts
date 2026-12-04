import type { Prisma } from '@prisma/client';
import { normalizeVehicleMakeAlias } from '../catalog/vehicle-make-alias.util.js';

const PREFIX_LETTERS = 2;

/** Lookup key of a make name; the same normalisation the vehicle make aliases use. */
export function laborMakeKey(make: string): string {
  return normalizeVehicleMakeAlias(make);
}

/** Per-make prefix options, keyed by normalised make; blank or invalid entries are dropped. */
export function normalizeLaborMakePrefixes(
  raw: unknown,
): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const entries: Array<[string, string]> = [];
  for (const [make, prefix] of Object.entries(raw)) {
    const key = laborMakeKey(make);
    if (key && typeof prefix === 'string' && prefix.trim()) {
      entries.push([key, prefix.trim().toUpperCase()]);
    }
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** Configured prefix of a make, else its first two letters, uppercase, plus a dash. */
export function resolveLaborMakePrefix(
  keys: { canonical: string; raw: string },
  prefixes: Record<string, string> | undefined,
): string {
  return (
    prefixes?.[keys.canonical] ??
    prefixes?.[keys.raw] ??
    `${keys.canonical.slice(0, PREFIX_LETTERS)}-`
  );
}

/** Key of the make's brand when its name or an alias resolves to one, else its own key. */
export function canonicalLaborMakeKey(
  make: string,
  canonicalByKey: Map<string, string> | undefined,
): { canonical: string; raw: string } {
  const raw = laborMakeKey(make);
  return { canonical: canonicalByKey?.get(raw) ?? raw, raw };
}

/** Finds or creates the vehicle make brand of a labor operation (tenant-scoped). */
export async function resolveLaborMakeBrandId(
  tx: Prisma.TransactionClient,
  tenantId: string,
  make: string,
): Promise<number> {
  const normalizedName = laborMakeKey(make);
  const alias = await tx.vehicleMakeAlias.findFirst({
    where: {
      tenant_id: tenantId,
      alias_normalized: normalizedName,
      brand: { tenant_id: tenantId, isVehicleMake: true },
    },
    select: { brand_id: true },
  });
  if (alias) {
    return alias.brand_id;
  }
  const brand = await tx.brand.upsert({
    where: {
      tenant_id_normalized_name: {
        tenant_id: tenantId,
        normalized_name: normalizedName,
      },
    },
    update: { isVehicleMake: true },
    create: {
      tenant_id: tenantId,
      name: make.trim(),
      normalized_name: normalizedName,
      isVehicleMake: true,
      isPartManufacturer: false,
    },
    select: { id: true },
  });
  return brand.id;
}
