import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, type BankTransaction } from '@prisma/client';

export const BANK_BONUS_AMOUNT_MISMATCH = 'BANK_BONUS_AMOUNT_MISMATCH';
export const BANK_CUSTOMER_CREDIT_USED = 'BANK_CUSTOMER_CREDIT_USED';

/** How an ignored credit was filed; shown instead of a typed reason. */
export const BANK_FILED_AS = ['CUSTOMER_CREDIT', 'SUPPLIER_BONUS'] as const;
export type BankFiledAs = (typeof BANK_FILED_AS)[number];

/** The site the credit is kept at: the first one the user may work in that belongs to the receiving company. */
export async function advanceSiteId(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  siteIds: readonly string[],
): Promise<string | null> {
  const site = await tx.site.findFirst({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      id: { in: [...siteIds] },
    },
    orderBy: { id: 'asc' },
    select: { id: true },
  });
  return site?.id ?? null;
}

/** AUT-2925: the undo of a filed credit takes the customer credit back, unless it was used. */
export async function reverseCustomerAdvance(
  tx: Prisma.TransactionClient,
  tenantId: string,
  transactionId: string,
) {
  const advances = await tx.customerAdvance.findMany({
    where: {
      tenant_id: tenantId,
      bank_transaction_id: transactionId,
      reversed_at: null,
    },
    select: { id: true, amount: true },
  });
  for (const advance of advances) {
    const { count } = await tx.customerAdvance.updateMany({
      where: {
        id: advance.id,
        tenant_id: tenantId,
        reversed_at: null,
        paid_back_on: null,
        remaining_amount: advance.amount,
      },
      data: {
        reversed_at: new Date(),
        remaining_amount: new Prisma.Decimal(0),
      },
    });
    if (count !== 1) {
      throw new ConflictException({
        code: BANK_CUSTOMER_CREDIT_USED,
        message: 'The customer credit was already used or paid back.',
      });
    }
  }
}

function bonusMismatch() {
  return new UnprocessableEntityException({
    code: BANK_BONUS_AMOUNT_MISMATCH,
    message: 'The supplier credit notes do not match this transfer.',
  });
}

/**
 * AUT-2925: the supplier paid its credit notes (bonus) to the bank. They must add up to the transfer and be
 * untouched; nothing is left to offset against bills afterwards. Purchase and input VAT are reduced by the notes.
 */
export async function settleSupplierCredits(
  tx: Prisma.TransactionClient,
  transfer: Pick<
    BankTransaction,
    'id' | 'tenant_id' | 'legal_entity_id' | 'amount'
  >,
  creditNoteIds: readonly string[],
) {
  const ids = [...new Set(creditNoteIds)];
  const notes = await tx.vendorCreditNote.findMany({
    where: {
      tenant_id: transfer.tenant_id,
      id: { in: ids },
      legal_entity_id: transfer.legal_entity_id,
      refunded_bank_transaction_id: null,
    },
    select: {
      id: true,
      vendor_id: true,
      total_amount: true,
      remaining_amount: true,
    },
  });
  const total = notes.reduce(
    (sum, note) => sum.plus(note.total_amount),
    new Prisma.Decimal(0),
  );
  const usable =
    notes.length === ids.length &&
    new Set(notes.map((note) => note.vendor_id)).size === 1 &&
    notes.every((note) => note.remaining_amount.equals(note.total_amount)) &&
    total.equals(transfer.amount);
  if (!usable) throw bonusMismatch();
  for (const note of notes) {
    const { count } = await tx.vendorCreditNote.updateMany({
      where: {
        id: note.id,
        tenant_id: transfer.tenant_id,
        refunded_bank_transaction_id: null,
        remaining_amount: note.total_amount,
      },
      data: {
        refunded_bank_transaction_id: transfer.id,
        remaining_amount: new Prisma.Decimal(0),
      },
    });
    if (count !== 1) throw bonusMismatch();
  }
}

/** AUT-2925: the undo opens the paid-out supplier credit notes again. */
export async function releaseSupplierCredits(
  tx: Prisma.TransactionClient,
  tenantId: string,
  transactionId: string,
) {
  const notes = await tx.vendorCreditNote.findMany({
    where: {
      tenant_id: tenantId,
      refunded_bank_transaction_id: transactionId,
    },
    select: { id: true, total_amount: true },
  });
  for (const note of notes) {
    await tx.vendorCreditNote.updateMany({
      where: { id: note.id, tenant_id: tenantId },
      data: {
        refunded_bank_transaction_id: null,
        remaining_amount: note.total_amount,
      },
    });
  }
}
