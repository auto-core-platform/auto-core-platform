import type { Prisma } from '@prisma/client';
import { resolveAuditActors } from '../../audit/audit-actor.resolver.js';
import { TenantContextStorage } from '../../common/services/tenant-context.storage.js';
import { buildAuditLogCreateData } from '../../prisma/prisma-audit.extension.js';
import type { VehicleListingPriceChangeDto } from './dto/vehicle-listing-price.dto.js';

/** AUT-3594: price changes live in the tenant's audit log, so no other table holds old and new price. */
const PRICE_AUDIT_ENTITY_TYPE = 'VehicleListing';

const HISTORY_LIMIT = 100;

const priceText = (price: Prisma.Decimal | null): string | null =>
  price === null ? null : price.toFixed(2);

/** Writes the audit row of a changed price, inside the transaction that saves it. */
export async function recordListingPriceChange(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  listing: { id: string; listing_ref: string },
  before: Prisma.Decimal | null,
  after: Prisma.Decimal | null,
): Promise<void> {
  const user = TenantContextStorage.getUser();
  if (!user?.tenantId || priceText(before) === priceText(after)) return;
  const data = buildAuditLogCreateData({
    actor: {
      tenantId: user.tenantId,
      user,
      requestMeta: TenantContextStorage.getRequestMeta(),
    },
    model: PRICE_AUDIT_ENTITY_TYPE,
    entityId: listing.id,
    action: 'UPDATE',
    before: { price_gross_eur: priceText(before) },
    after: { price_gross_eur: priceText(after) },
  });
  if (!data) return;
  await tx.auditLog.create({
    data: {
      ...data,
      entity_label: listing.listing_ref,
    } as Prisma.AuditLogUncheckedCreateInput,
  });
}

function priceOf(snapshot: Prisma.JsonValue): string | null {
  const price = (snapshot as { price_gross_eur?: unknown } | null)
    ?.price_gross_eur;
  return typeof price === 'string' ? price : null;
}

/** Price changes of one listing, newest first. */
export async function loadListingPriceHistory(
  prisma: Pick<Prisma.TransactionClient, 'auditLog' | 'tenantMember'>,
  tenantId: string,
  listingId: string,
): Promise<VehicleListingPriceChangeDto[]> {
  const rows = await prisma.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: PRICE_AUDIT_ENTITY_TYPE,
      entity_id: listingId,
    },
    orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
    take: HISTORY_LIMIT,
    select: {
      occurred_at: true,
      actor_user_id: true,
      before: true,
      after: true,
    },
  });
  const actors = await resolveAuditActors(
    prisma,
    tenantId,
    rows.map((row) => row.actor_user_id),
  );
  return rows.map((row) => ({
    changed_at: row.occurred_at.toISOString(),
    changed_by_name: actors.get(row.actor_user_id ?? '')?.name ?? null,
    old_price_gross_eur: priceOf(row.before),
    new_price_gross_eur: priceOf(row.after),
  }));
}
