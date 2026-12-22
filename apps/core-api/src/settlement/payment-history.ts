import {
  AuditLogAction,
  PaymentMethod,
  PaymentStatus,
  type Prisma,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { userDisplayName } from './settlement.mapper.js';

type HistoryRow = {
  id: string;
  method: PaymentMethod;
  status: PaymentStatus;
};

/** AUT-3319: who reversed the cash/card rows of a payment history, from the audit entry of the Storno. */
export async function loadReversalActorNames(
  prisma: PrismaService,
  tenantId: string,
  rows: readonly HistoryRow[],
): Promise<Map<string, string>> {
  const ids = rows
    .filter(
      (row) =>
        row.status === PaymentStatus.REVERSED &&
        (row.method === PaymentMethod.CASH ||
          row.method === PaymentMethod.CARD),
    )
    .map((row) => row.id);
  const names = new Map<string, string>();
  if (!ids.length) return names;
  const entries = await prisma.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: 'Payment',
      entity_id: { in: ids },
      action: AuditLogAction.UPDATE,
    },
    select: { entity_id: true, actor_user_id: true },
  });
  const users = await prisma.user.findMany({
    where: {
      id: { in: entries.flatMap((entry) => entry.actor_user_id ?? []) },
    },
    select: { id: true, firstName: true, lastName: true, email: true },
  });
  for (const entry of entries) {
    const name = userDisplayName(
      users.find((user) => user.id === entry.actor_user_id) ?? null,
    );
    if (name) names.set(entry.entity_id, name);
  }
  return names;
}

type PaymentHistoryRow = HistoryRow & {
  amount: Prisma.Decimal;
  currency: string;
  external_receipt_date: Date | null;
  external_receipt_number: string | null;
  bank_transaction_id: string | null;
  transfer_date: Date | null;
  transfer_reference: string | null;
  reversal_reason: string | null;
  bank_transaction: { booking_date: Date; bank_ref: string | null } | null;
};

/** One row of the payment history; only internal references, never payer data (AUT-2633). */
export function toPaymentHistoryItem(
  row: PaymentHistoryRow,
  reversedByName: string | undefined,
) {
  const {
    bank_transaction,
    bank_transaction_id,
    external_receipt_date,
    external_receipt_number,
    transfer_date,
    transfer_reference,
    reversal_reason,
    ...payment
  } = row;
  // A bank transfer without a statement row was recorded by hand (AUT-2640).
  const creditMovement =
    payment.method === PaymentMethod.CREDIT_REFUND ||
    payment.method === PaymentMethod.CREDIT_OFFSET;
  const manual =
    creditMovement ||
    (payment.method === PaymentMethod.BANK_TRANSFER &&
      bank_transaction_id === null);
  const bookingDate =
    bank_transaction?.booking_date ?? transfer_date ?? external_receipt_date;
  return {
    ...payment,
    amount: payment.amount.toFixed(2),
    manual,
    bookingDate: bookingDate?.toISOString().slice(0, 10) ?? null,
    reference:
      bank_transaction?.bank_ref ??
      transfer_reference ??
      external_receipt_number,
    reversalReason:
      creditMovement || bank_transaction_id === null ? reversal_reason : null,
    ...(reversedByName ? { reversedByName } : {}),
  };
}
