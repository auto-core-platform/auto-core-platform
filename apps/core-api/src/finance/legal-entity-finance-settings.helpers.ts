import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export const DEFAULT_INVOICE_PREFIX = 'RE-{YYYY}-';
export const INVOICE_PREFIX_IN_USE_CODE = 'INVOICE_PREFIX_IN_USE';

type Db = Pick<
  Prisma.TransactionClient,
  'legalEntity' | 'legalEntityFinanceSettings' | 'financeSettings' | 'site'
>;

export type LegalEntityFinanceSettingsRow = {
  id: string;
  legal_entity_id: string;
  invoice_prefix: string;
  next_invoice_number: number;
  lock_date: Date | null;
};

/** The oldest legal entity of the tenant: it carries the pre-AUT-1651 tenant-wide state. */
export async function primaryLegalEntityId(
  db: Pick<Db, 'legalEntity'>,
  tenantId: string,
): Promise<string | null> {
  const entity = await db.legalEntity.findFirst({
    where: { tenant_id: tenantId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  return entity?.id ?? null;
}

/**
 * Legal entity a number or lock date belongs to: the explicit one (must exist in the tenant),
 * else the one of the site, else the primary entity. Null only for tenants without legal entity.
 */
export async function resolveLegalEntityId(
  db: Pick<Db, 'legalEntity' | 'site'>,
  tenantId: string,
  options: { legalEntityId?: string | null; siteId?: string | null } = {},
): Promise<string | null> {
  if (options.legalEntityId) {
    const entity = await db.legalEntity.findFirst({
      where: { id: options.legalEntityId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!entity) {
      throw new NotFoundException('Legal entity not found.');
    }
    return entity.id;
  }
  if (options.siteId) {
    const site = await db.site.findFirst({
      where: { id: options.siteId, tenant_id: tenantId },
      select: { legal_entity_id: true },
    });
    if (site?.legal_entity_id) {
      return site.legal_entity_id;
    }
  }
  return primaryLegalEntityId(db, tenantId);
}

function nextFreePrefix(used: ReadonlySet<string>, count: number): string {
  let rank = count + 1;
  while (used.has(`RE${rank}-{YYYY}-`)) {
    rank += 1;
  }
  return `RE${rank}-{YYYY}-`;
}

/**
 * Settings row of one legal entity, created on first use. The first entity of a tenant takes over the
 * tenant-wide values; later entities get their own prefix (RE2-, RE3-, ...) so invoice numbers stay
 * unique per tenant.
 */
export async function ensureLegalEntityFinanceSettings(
  db: Db,
  tenantId: string,
  legalEntityId: string,
): Promise<LegalEntityFinanceSettingsRow> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const existing = await db.legalEntityFinanceSettings.findFirst({
      where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    });
    if (existing) {
      return existing;
    }
    const others = await db.legalEntityFinanceSettings.findMany({
      where: { tenant_id: tenantId },
      select: { invoice_prefix: true },
    });
    const tenantWide =
      others.length === 0
        ? await db.financeSettings.findFirst({
            where: { tenant_id: tenantId },
            select: {
              invoice_prefix: true,
              next_invoice_number: true,
              lock_date: true,
            },
          })
        : null;
    await db.legalEntityFinanceSettings.createMany({
      data: [
        {
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
          invoice_prefix:
            others.length === 0
              ? (tenantWide?.invoice_prefix ?? DEFAULT_INVOICE_PREFIX)
              : nextFreePrefix(
                  new Set(others.map((row) => row.invoice_prefix)),
                  others.length,
                ),
          next_invoice_number: tenantWide?.next_invoice_number ?? 1,
          lock_date: tenantWide?.lock_date ?? null,
        },
      ],
      skipDuplicates: true,
    });
  }
  throw new ConflictException(
    'Could not initialise the finance settings of the legal entity.',
  );
}

/** Lock date of one legal entity; null when the entity has no settings yet. */
export async function loadLegalEntityLockDate(
  db: Pick<Db, 'legalEntityFinanceSettings'>,
  tenantId: string,
  legalEntityId: string,
): Promise<Date | null> {
  const row = await db.legalEntityFinanceSettings.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    select: { lock_date: true },
  });
  return row?.lock_date ?? null;
}

/**
 * Lock date the accounting export applies to one legal entity: its own settings row. Without a row
 * (data from before AUT-1651) only the primary entity falls back to the tenant-wide value; other
 * entities have no lock yet. Bookings read the row only (AUT-1651 backfilled every entity), so the
 * fallback differs only for a primary entity without a row.
 */
export async function loadExportLockDate(
  db: Pick<
    Db,
    'legalEntity' | 'legalEntityFinanceSettings' | 'financeSettings'
  >,
  tenantId: string,
  legalEntityId: string,
): Promise<Date | null> {
  const row = await db.legalEntityFinanceSettings.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    select: { lock_date: true },
  });
  if (row) {
    return row.lock_date;
  }
  if ((await primaryLegalEntityId(db, tenantId)) !== legalEntityId) {
    return null;
  }
  const tenantWide = await db.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { lock_date: true },
  });
  return tenantWide?.lock_date ?? null;
}

/** Mirrors the primary entity's values into the tenant-wide row (single-entity tenants see no change). */
export async function mirrorPrimaryToTenantSettings(
  db: Db,
  tenantId: string,
  legalEntityId: string,
  data: {
    invoice_prefix?: string;
    next_invoice_number?: number;
    lock_date?: Date | null;
  },
): Promise<void> {
  if ((await primaryLegalEntityId(db, tenantId)) !== legalEntityId) {
    return;
  }
  await db.financeSettings.updateMany({ where: { tenant_id: tenantId }, data });
}

/** Active legal entities of the tenant, for the entity picker of the finance settings. */
export async function listActiveLegalEntities(
  db: Pick<Db, 'legalEntity'>,
  tenantId: string,
): Promise<Array<{ id: string; name: string }>> {
  return db.legalEntity.findMany({
    where: { tenant_id: tenantId, is_active: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true },
  });
}

/**
 * AUT-2921: the mirror of an unlock, without an automatic history entry. The unlock writes the one
 * entry that carries the reason; the audit extension records `updateMany` on FinanceSettings and would
 * add a second one. It does not record `updateManyAndReturn`, which stays tenant-scoped.
 */
export async function mirrorPrimaryUnlockToTenantSettings(
  db: Db,
  tenantId: string,
  legalEntityId: string,
  lockDate: Date | null,
): Promise<void> {
  if ((await primaryLegalEntityId(db, tenantId)) !== legalEntityId) {
    return;
  }
  await db.financeSettings.updateManyAndReturn({
    where: { tenant_id: tenantId },
    data: { lock_date: lockDate },
    select: { id: true },
  });
}
