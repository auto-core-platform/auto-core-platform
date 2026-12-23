import type { CustomerBlockLevel } from '@prisma/client';
import { isCustomerBlockedForAction } from '../customer/customer-block.helpers.js';
import type { TyreSwapReminderSkippedDto } from './dto/tyre-swap-reminder.dto.js';

/** A customer reminded within this many days is left out of the next round. */
export const TYRE_SWAP_REMINDER_COOLDOWN_DAYS = 14;

export function tyreSwapReminderCooldownStart(now: Date): Date {
  return new Date(
    now.getTime() - TYRE_SWAP_REMINDER_COOLDOWN_DAYS * 24 * 60 * 60 * 1000,
  );
}

/**
 * Why a set needs no reminder, or null when it does. A fully blocked customer is never invited, a
 * booked vehicle needs no invitation, and a recently reminded customer is not mailed again.
 */
export function tyreSwapReminderSkip(input: {
  tyreSetId: string;
  blockLevel: CustomerBlockLevel | null;
  appointmentAt: string | undefined;
  lastRemindedAt: Date | undefined;
}): TyreSwapReminderSkippedDto | null {
  const { tyreSetId, appointmentAt, lastRemindedAt } = input;
  if (isCustomerBlockedForAction(input.blockLevel, 'ORDERS')) {
    return { tyreSetId, reason: 'CUSTOMER_BLOCKED' };
  }
  if (appointmentAt) {
    return { tyreSetId, reason: 'HAS_APPOINTMENT', date: appointmentAt };
  }
  if (lastRemindedAt) {
    return {
      tyreSetId,
      reason: 'RECENTLY_REMINDED',
      date: lastRemindedAt.toISOString(),
    };
  }
  return null;
}
