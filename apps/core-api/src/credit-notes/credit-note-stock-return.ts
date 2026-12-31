import { ConflictException, NotFoundException } from '@nestjs/common';
import { CreditNoteStatus, Prisma, TransactionType } from '@prisma/client';

import Decimal = Prisma.Decimal;

/**
 * Goods of a finalized credit note going back into stock (AUT-2949). The receipt carries the credit note number
 * as its ledger reference, so the booked quantity is read from the ledger and survives reloads.
 */

type StockReturnReadClient = Pick<
  Prisma.TransactionClient,
  'creditNoteItem' | 'inventoryTransaction'
>;

export type StockReturnCreditNote = {
  id: string;
  status: CreditNoteStatus;
  credit_number: string | null;
  billing_error: boolean;
};

export type StockReturnStatusLine = {
  itemId: string;
  creditedQuantity: string;
  bookedQuantity: string;
  remainingQuantity: string;
  lastBookedAt: string | null;
};

/** Credited and already booked quantity per stock item; empty unless the note is finalized and goods came back. */
export async function loadStockReturnLines(
  db: StockReturnReadClient,
  tenantId: string,
  creditNote: StockReturnCreditNote,
): Promise<StockReturnStatusLine[]> {
  if (
    creditNote.status !== CreditNoteStatus.FINALIZED ||
    !creditNote.credit_number ||
    creditNote.billing_error
  ) {
    return [];
  }
  const items = await db.creditNoteItem.findMany({
    where: {
      tenant_id: tenantId,
      credit_note_id: creditNote.id,
      original_invoice_item: { catalog_item_id: { not: null } },
    },
    select: {
      quantity: true,
      original_invoice_item: { select: { catalog_item_id: true } },
    },
  });
  const credited = new Map<string, Decimal>();
  for (const item of items) {
    const itemId = item.original_invoice_item.catalog_item_id as string;
    credited.set(
      itemId,
      (credited.get(itemId) ?? new Decimal(0)).add(item.quantity),
    );
  }
  if (credited.size === 0) return [];

  // site-scope-exempt: returned goods count wherever they were put away, or they could be booked twice (AUT-2949)
  const receipts = await db.inventoryTransaction.findMany({
    where: {
      tenant_id: tenantId,
      type: TransactionType.PURCHASE_RECEIPT,
      reference_id: creditNote.credit_number,
      item_id: { in: [...credited.keys()] },
    },
    select: { item_id: true, quantity: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });

  return [...credited].map(([itemId, creditedQuantity]) => {
    const booked = receipts.filter((row) => row.item_id === itemId);
    const bookedQuantity = booked.reduce(
      (sum, row) => sum.add(row.quantity),
      new Decimal(0),
    );
    return {
      itemId,
      creditedQuantity: creditedQuantity.toString(),
      bookedQuantity: bookedQuantity.toString(),
      remainingQuantity: Decimal.max(
        creditedQuantity.sub(bookedQuantity),
        0,
      ).toString(),
      lastBookedAt: booked.at(-1)?.createdAt.toISOString() ?? null,
    };
  });
}

/** A write that changes nothing takes the row lock: a second receipt or a reversal (AUT-4541) waits for the first. */
export async function lockCreditNoteRow(
  tx: Prisma.TransactionClient,
  tenantId: string,
  creditNoteId: string,
): Promise<void> {
  await tx.creditNote.updateMany({
    where: { tenant_id: tenantId, id: creditNoteId },
    data: { version: { increment: 0 } },
  });
}

/**
 * Locks the credit note for the rest of the receipt transaction and refuses more than the open rest, so a
 * double click or a second tab cannot book the goods twice. Returns the ledger reference of the receipt.
 */
export async function lockCreditNoteStockReturn(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    creditNoteId: string;
    itemId: string;
    quantity: number;
    authorizedSiteIds: string[];
  },
): Promise<string> {
  const { tenantId, creditNoteId, itemId } = input;
  await lockCreditNoteRow(tx, tenantId, creditNoteId);
  const creditNote = await tx.creditNote.findFirst({
    where: {
      tenant_id: tenantId,
      id: creditNoteId,
      site_id: { in: input.authorizedSiteIds },
    },
    select: {
      id: true,
      status: true,
      credit_number: true,
      billing_error: true,
    },
  });
  if (!creditNote) throw new NotFoundException('Credit note not found');
  if (creditNote.billing_error) {
    throw new ConflictException({
      code: 'CREDIT_NOTE_GOODS_STAY_WITH_CUSTOMER',
      message: 'Billing error: the goods stay with the customer.',
    });
  }

  const line = (await loadStockReturnLines(tx, tenantId, creditNote)).find(
    (entry) => entry.itemId === itemId,
  );
  const remaining = line?.remainingQuantity ?? '0';
  if (new Decimal(input.quantity).greaterThan(remaining)) {
    throw new ConflictException({
      code: 'CREDIT_NOTE_STOCK_RETURN_EXCEEDED',
      message: `Only ${remaining} of the credited quantity can still be received.`,
      remaining,
    });
  }
  return creditNote.credit_number as string;
}
