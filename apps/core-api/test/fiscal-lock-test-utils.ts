import type { Prisma } from '@prisma/client';
import { ensureLegalEntityFinanceSettings } from '../src/finance/legal-entity-finance-settings.helpers.js';

type LockWriter = Pick<
  Prisma.TransactionClient,
  | 'legalEntity'
  | 'legalEntityFinanceSettings'
  | 'financeSettings'
  | 'site'
  | 'creditNoteSequence'
>;

/**
 * Seeds a fiscal lock date directly (the API only accepts past dates, AUT-1639). Since AUT-1651 the lock is
 * kept per legal entity, so every entity of the tenant gets it; the tenant-wide row mirrors the primary one.
 */
export async function seedTenantLockDate(
  db: LockWriter,
  tenantId: string,
  lockDate: Date | null,
): Promise<void> {
  // Entity rows are created lazily, so make sure each one exists before it receives the lock.
  const entities = await db.legalEntity.findMany({
    where: { tenant_id: tenantId },
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  for (const { id } of entities) {
    await ensureLegalEntityFinanceSettings(db, tenantId, id);
  }
  const where = { tenant_id: tenantId };
  await db.financeSettings.updateMany({
    where,
    data: { lock_date: lockDate },
  });
  // An unlock leaves a closing date behind (AUT-4900).
  await db.legalEntityFinanceSettings.updateMany({
    where,
    data: { lock_date: lockDate, closing_date: null },
  });
}
