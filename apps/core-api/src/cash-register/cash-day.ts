import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type LegalEntityCountry } from '@prisma/client';
import { resolveCountryPack } from '../common/country-pack/country-pack.registry.js';
import { BOOKED_STATES } from './movements/cash-balance.js';

/** The calendar day of an instant where the register stands. */
export function businessDay(
  instant: Date,
  country: LegalEntityCountry,
): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: resolveCountryPack(country).timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/** The oldest day before today that has movements and no closing, as `YYYY-MM-DD`; else null. */
export async function openDayBefore(
  db: Prisma.TransactionClient,
  register: { id: string; tenant_id: string; country: LegalEntityCountry },
  now: Date = new Date(),
): Promise<string | null> {
  const oldest = await db.cashMovement.findFirst({
    where: {
      tenant_id: register.tenant_id,
      register_id: register.id,
      closing_id: null,
      signing_state: { in: BOOKED_STATES },
    },
    orderBy: { started_at: 'asc' },
    select: { started_at: true },
  });
  if (!oldest) return null;
  const day = businessDay(oldest.started_at, register.country);
  return day < businessDay(now, register.country) ? day : null;
}

/** AUT-4491: the first payment of a new day waits until the earlier day is closed. */
export async function assertDayBeforeClosed(
  db: Prisma.TransactionClient,
  register: { id: string; tenant_id: string; country: LegalEntityCountry },
): Promise<void> {
  if (await openDayBefore(db, register)) {
    throw new UnprocessableEntityException({
      code: 'REGISTER_CLOSING_REQUIRED',
      message: 'Close the earlier day first (cash book).',
    });
  }
}

/** A count that was started and left alone frees the register after this long. */
export const CLOSING_LOCK_MS = 15 * 60_000;

export function countRunning(
  register: { closing_started_at: Date | null },
  now: Date = new Date(),
): boolean {
  return (
    register.closing_started_at !== null &&
    now.getTime() - register.closing_started_at.getTime() < CLOSING_LOCK_MS
  );
}
