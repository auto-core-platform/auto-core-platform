import { Prisma } from '@prisma/client';

/** Minutes per AW when neither the make nor the tenant configures one. */
export const DEFAULT_AW_MINUTES = 6;

type AwMinutesClient = Pick<
  Prisma.TransactionClient,
  'catalogProviderSettings' | 'vehicle' | 'catalogOemConcernMake'
>;

/** The single AW → hours conversion: internal and catalog labor lines both use it. */
export function awToHours(
  standardAw: Prisma.Decimal.Value,
  awMinutes: number,
): Prisma.Decimal {
  return new Prisma.Decimal(standardAw).mul(awMinutes).div(60);
}

/** Tenant default minutes per AW (catalog provider settings, else 6). */
export async function loadTenantAwMinutes(
  client: Pick<AwMinutesClient, 'catalogProviderSettings'>,
  tenantId: string,
): Promise<number> {
  const settings = await client.catalogProviderSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { aw_minutes: true },
  });
  return settings?.aw_minutes ?? DEFAULT_AW_MINUTES;
}

/** Minutes per AW for a vehicle: its make's concern, else the tenant default. */
export async function resolveAwMinutes(
  client: AwMinutesClient,
  tenantId: string,
  vehicleId: string | null | undefined,
  tenantDefault: number,
): Promise<number> {
  if (!vehicleId) return tenantDefault;
  const vehicle = await client.vehicle.findFirst({
    where: { id: vehicleId, tenant_id: tenantId },
    select: { make_brand_id: true },
  });
  if (vehicle?.make_brand_id == null) return tenantDefault;
  const assignment = await client.catalogOemConcernMake.findFirst({
    where: { tenant_id: tenantId, brand_id: vehicle.make_brand_id },
    select: { concern: { select: { aw_minutes: true } } },
  });
  return assignment?.concern.aw_minutes ?? tenantDefault;
}
