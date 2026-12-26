import { BadRequestException, ConflictException } from '@nestjs/common';
import { AuditLogAction, Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import {
  PURCHASE_PAYMENT_ERROR_CODES as CODES,
  maxSkonto,
} from './purchase-invoice-payment.helpers.js';

/** Skonto beyond rate or deadline needs the override permission and a note (AUT-2573). */
export function assertSkontoOverride(
  canOverride: boolean,
  note: string | null,
): void {
  if (!canOverride) {
    throw new ConflictException({
      code: CODES.SKONTO_NOT_ALLOWED,
      message: 'The Skonto exceeds the rate or the deadline of the bill.',
    });
  }
  if (!note) {
    throw new BadRequestException({
      code: CODES.SKONTO_NOTE_REQUIRED,
      message: 'A deviating Skonto needs a note.',
    });
  }
}

export async function auditSkontoOverride(
  audit: AuditService,
  tx: Prisma.TransactionClient,
  invoice: {
    id: string;
    total_amount: Prisma.Decimal.Value;
    skonto_percent: Prisma.Decimal.Value | null;
  },
  earlierDiscount: Prisma.Decimal,
  discount: Prisma.Decimal,
  note: string | null,
): Promise<void> {
  const allowed = maxSkonto(
    invoice.total_amount,
    invoice.skonto_percent,
  ).toFixed(2);
  await audit.recordTenantMutation(
    {
      entityType: 'PurchaseInvoice',
      entityId: invoice.id,
      action: AuditLogAction.UPDATE,
      source: 'purchase-invoice-payment-skonto-override',
      before: { skonto_allowed: allowed },
      after: { skonto_applied: discount.toFixed(2), note },
      diff: {
        skonto: {
          before: allowed,
          after: earlierDiscount.plus(discount).toFixed(2),
        },
        note: { before: null, after: note },
      },
    },
    tx,
  );
}
