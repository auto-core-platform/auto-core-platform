import type { Prisma } from '@prisma/client';
import {
  hasLaterMarginRecovery,
  isCreditedSinceRecovery,
} from '../finance/write-off/bad-debt.js';
import {
  badDebtNewerRecoveryFirst,
  badDebtRecoveryCredited,
} from './bad-debt.errors.js';

/** AUT-4237: refuses a payment reversal that would leave the VAT of a written-off receivable wrong. */
export async function assertRecoveryReversible(
  tx: Prisma.TransactionClient,
  tenantId: string,
  paymentId: string,
): Promise<void> {
  if (await hasLaterMarginRecovery(tx, tenantId, paymentId)) {
    throw badDebtNewerRecoveryFirst();
  }
  if (await isCreditedSinceRecovery(tx, tenantId, paymentId)) {
    throw badDebtRecoveryCredited();
  }
}
