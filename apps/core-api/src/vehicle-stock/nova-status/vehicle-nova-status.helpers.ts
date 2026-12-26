import { ForbiddenException } from '@nestjs/common';
import type { Prisma, VehicleNovaEntry } from '@prisma/client';
import { findCountryPack } from '../../common/country-pack/country-pack.registry.js';
import { viennaToday } from '../../finance/receivables/receivables-bucket.js';

/** Newest first; the first row is the car's NoVA status (AUT-4568). */
export const NOVA_HISTORY_ORDER: Prisma.VehicleNovaEntryOrderByWithRelationInput[] =
  [{ createdAt: 'desc' }, { id: 'desc' }];

/** NoVA is Austrian only: refuses like the `CapabilityGuard` when the site's company is not Austrian. */
export async function assertNovaSite(
  db: Pick<Prisma.TransactionClient, 'site'>,
  tenantId: string,
  siteId: string,
): Promise<void> {
  if (await isNovaSite(db, tenantId, siteId)) return;
  throw new ForbiddenException({
    code: 'CAPABILITY_UNAVAILABLE',
    message: 'This feature is unavailable for the active legal entity.',
  });
}

/**
 * The contained NoVA of a draft after an update, judged by the site the draft will belong to. Setting
 * it needs an Austrian site; a draft that ends up elsewhere loses a stored amount, which nobody there
 * could see or clear.
 */
export async function containedNovaPatch<
  Dto extends { contained_nova_amount?: number | null },
>(
  db: Pick<Prisma.TransactionClient, 'site'>,
  tenantId: string,
  draftSiteId: string,
  dto: Dto,
  storedAmount: Prisma.Decimal | null,
): Promise<Dto> {
  if (dto.contained_nova_amount != null) {
    await assertNovaSite(db, tenantId, draftSiteId);
    return dto;
  }
  if (storedAmount == null) return dto;
  if (await isNovaSite(db, tenantId, draftSiteId)) return dto;
  return { ...dto, contained_nova_amount: null };
}

async function isNovaSite(
  db: Pick<Prisma.TransactionClient, 'site'>,
  tenantId: string,
  siteId: string,
): Promise<boolean> {
  const site = await db.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { legal_entity: { select: { country_iso: true } } },
  });
  return (
    findCountryPack(site?.legal_entity.country_iso)?.capabilities.nova === true
  );
}

type PurchaseNovaParams = {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  vehicleId: string;
  purchaseId: string;
  userId: string | undefined;
};

/** Receipt of a purchase with contained NoVA: the car is `PAID` from that day. Writes no money fields. */
export async function recordPurchaseNova(
  params: PurchaseNovaParams & { amount: Prisma.Decimal },
): Promise<void> {
  const { tx, tenantId } = params;
  if (!(await isNovaSite(tx, tenantId, params.siteId))) return;
  await tx.vehicleNovaEntry.create({
    data: {
      tenant_id: tenantId,
      vehicle_id: params.vehicleId,
      vehicle_purchase_id: params.purchaseId,
      status: 'PAID',
      paid_on: new Date(`${viennaToday()}T00:00:00.000Z`),
      amount: params.amount,
      source: 'PURCHASE',
      created_by_user_id: params.userId ?? null,
    },
  });
}

/**
 * Cancelled receipt: appends the status from before the purchase's entry. A later change (by hand or
 * by another purchase) stays, because it is newer information about the car.
 */
export async function revertPurchaseNova(
  params: PurchaseNovaParams,
): Promise<void> {
  const { tx, tenantId, vehicleId, purchaseId } = params;
  const [latest, previous] = await tx.vehicleNovaEntry.findMany({
    where: { tenant_id: tenantId, vehicle_id: vehicleId },
    orderBy: NOVA_HISTORY_ORDER,
    take: 2,
  });
  if (latest?.vehicle_purchase_id !== purchaseId) return;
  await tx.vehicleNovaEntry.create({
    data: {
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      vehicle_purchase_id: purchaseId,
      ...restoredValues(previous),
      created_by_user_id: params.userId ?? null,
    },
  });
}

function restoredValues(previous: VehicleNovaEntry | undefined) {
  if (!previous) return { status: 'UNKNOWN' as const };
  return {
    status: previous.status,
    paid_on: previous.paid_on,
    amount: previous.amount,
    source: previous.source,
    reason: previous.reason,
    document_storage_bucket: previous.document_storage_bucket,
    document_storage_key: previous.document_storage_key,
    document_filename: previous.document_filename,
    document_content_type: previous.document_content_type,
  };
}
