import { UnprocessableEntityException } from '@nestjs/common';
import { CashMovementState, CashRegisterState, Prisma } from '@prisma/client';
import { resolveCountryPack } from '../common/country-pack/country-pack.registry.js';
import { isInLockedFiscalPeriod } from './fiscal-lock.helpers.js';

/** AUT-4491: a lock date cannot be set to a day with register movements that are not closed. */
export async function assertRegisterDaysClosed(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  lockDate: Date,
): Promise<void> {
  const oldest = await tx.cashMovement.findFirst({
    where: {
      tenant_id: tenantId,
      closing_id: null,
      signing_state: {
        in: [
          CashMovementState.PENDING,
          CashMovementState.SIGNED,
          CashMovementState.UNSIGNED_TSE_FAILURE,
          CashMovementState.NOT_REQUIRED,
        ],
      },
      // A retired register takes no closing any more, so it cannot hold a lock date back.
      register: {
        legal_entity_id: legalEntityId,
        state: { not: CashRegisterState.DECOMMISSIONED },
      },
    },
    orderBy: { started_at: 'asc' },
    select: { started_at: true, country: true },
  });
  if (
    oldest &&
    isInLockedFiscalPeriod(
      oldest.started_at,
      lockDate,
      resolveCountryPack(oldest.country).timeZone,
    )
  ) {
    throw new UnprocessableEntityException({
      code: 'REGISTER_DAYS_NOT_CLOSED',
      message: 'Close all register days up to this date first.',
    });
  }
}
