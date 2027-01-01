import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  assertNotInLockedFiscalPeriod,
  isInLockedFiscalPeriod,
  loadEffectiveLockDate,
  lockFinanceSettingsAndLoadLockDate,
} from '../finance/fiscal-lock.helpers.js';
import { lockSites } from '../site/document-retarget.helpers.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import type { CountAccess } from './inventory-count-transitions.js';

/** AUT-4893: differences are booked on the count date or today, never on another day. */
export const COUNT_POSTING_DAYS = ['COUNT_DATE', 'TODAY'] as const;
export type CountPostingDay = (typeof COUNT_POSTING_DAYS)[number];

const utcDay = (isoDay: string) => new Date(`${isoDay}T00:00:00.000Z`);

/** A count date in the future is booked today. */
function postingDateOf(day: CountPostingDay, countDate: Date, now: Date): Date {
  const today = utcDay(viennaIsoDay(now));
  return day === 'COUNT_DATE' && countDate < today ? countDate : today;
}

/**
 * The day to book on, checked against the lock date of the company. Holds the finance settings until the transaction
 * ends, so nobody can lock the month while the count is posted. Site before finance settings: the ADR-0023 lock order.
 */
export async function lockPostingDate(
  tx: Prisma.TransactionClient,
  { tenantId, siteId }: CountAccess,
  countId: string,
  day: CountPostingDay,
): Promise<Date> {
  await lockSites(tx, tenantId, [siteId], 'FOR NO KEY UPDATE');
  const count = await tx.inventoryCount.findFirst({
    where: { id: countId, tenant_id: tenantId, site_id: siteId },
    select: {
      effective_date: true,
      site: { select: { legal_entity_id: true } },
    },
  });
  if (!count) {
    throw new NotFoundException(`Inventory count ${countId} not found`);
  }
  const lockDate = await lockFinanceSettingsAndLoadLockDate(
    tx,
    tenantId,
    count.site.legal_entity_id,
  );
  const postingDate = postingDateOf(day, count.effective_date, new Date());
  assertNotInLockedFiscalPeriod(postingDate, lockDate);
  return postingDate;
}

/** Whether the dialog may offer the count date: it is in the past and its period is open. */
export async function countDateOffer(
  client: Prisma.TransactionClient,
  tenantId: string,
  count: { effective_date: Date; site: { legal_entity_id: string } },
): Promise<{
  countDateBookable: boolean;
  countDateLockedUntil: string | null;
}> {
  if (count.effective_date >= utcDay(viennaIsoDay(new Date()))) {
    return { countDateBookable: false, countDateLockedUntil: null };
  }
  const lockDate = await loadEffectiveLockDate(
    client,
    tenantId,
    count.site.legal_entity_id,
  );
  const isLocked = isInLockedFiscalPeriod(count.effective_date, lockDate);
  return {
    countDateBookable: !isLocked,
    countDateLockedUntil: isLocked
      ? (lockDate?.toISOString().slice(0, 10) ?? null)
      : null,
  };
}
