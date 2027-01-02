import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  loadStockReturnLines,
  lockCreditNoteStockReturn,
} from './credit-note-stock-return.js';

const creditItem = (itemId: string, quantity: string) => ({
  quantity: new Prisma.Decimal(quantity),
  original_invoice_item: { catalog_item_id: itemId },
});
const receipt = (quantity: string, createdAt: Date) => ({
  item_id: 'item-1',
  quantity: new Prisma.Decimal(quantity),
  createdAt,
});
const finalized = {
  id: 'cn-1',
  status: 'FINALIZED' as const,
  credit_number: 'CN-2026-0026',
  billing_error: false,
};
const bookedAt = new Date();

function fakeDb(receipts: ReturnType<typeof receipt>[] = []) {
  return {
    creditNote: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue(finalized),
    },
    creditNoteItem: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          creditItem('item-1', '1'),
          creditItem('item-1', '1'),
        ]),
    },
    inventoryTransaction: { findMany: vi.fn().mockResolvedValue(receipts) },
  };
}

const lock = (db: ReturnType<typeof fakeDb>, quantity: number) =>
  lockCreditNoteStockReturn(db as never, {
    tenantId: 'tenant-1',
    creditNoteId: 'cn-1',
    itemId: 'item-1',
    quantity,
    authorizedSiteIds: ['site-1'],
  });

describe('credit note stock return', () => {
  it('sums the credited lines and shows the rest after a partial booking', async () => {
    const db = fakeDb([receipt('1', bookedAt)]);
    await expect(
      loadStockReturnLines(db as never, 'tenant-1', finalized),
    ).resolves.toEqual([
      {
        itemId: 'item-1',
        creditedQuantity: '2',
        bookedQuantity: '1',
        remainingQuantity: '1',
        lastBookedAt: bookedAt.toISOString(),
      },
    ]);
    expect(db.creditNoteItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
    expect(db.inventoryTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          reference_id: 'CN-2026-0026',
        }),
      }),
    );
  });

  it('returns no lines for a draft', async () => {
    const db = fakeDb();
    await expect(
      loadStockReturnLines(db as never, 'tenant-1', {
        ...finalized,
        status: 'DRAFT',
      }),
    ).resolves.toEqual([]);
    expect(db.creditNoteItem.findMany).not.toHaveBeenCalled();
  });

  it('has no goods to return for a billing error (AUT-4541)', async () => {
    const db = fakeDb();
    const billingError = { ...finalized, billing_error: true };
    await expect(
      loadStockReturnLines(db as never, 'tenant-1', billingError),
    ).resolves.toEqual([]);

    db.creditNote.findFirst.mockResolvedValue(billingError);
    await expect(lock(db, 1)).rejects.toMatchObject({
      status: 409,
      response: { code: 'CREDIT_NOTE_GOODS_STAY_WITH_CUSTOMER' },
    });
  });

  it('locks the note before counting and returns its number as ledger reference', async () => {
    const db = fakeDb([receipt('1', bookedAt)]);
    await expect(lock(db, 1)).resolves.toBe('CN-2026-0026');
    expect(db.creditNote.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', id: 'cn-1' },
      }),
    );
    expect(db.creditNote.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      db.inventoryTransaction.findMany.mock.invocationCallOrder[0],
    );
  });

  it('refuses more than the open rest with a code', async () => {
    const error = await lock(fakeDb([receipt('2', bookedAt)]), 1).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'CREDIT_NOTE_STOCK_RETURN_EXCEEDED',
      remaining: '0',
    });
  });

  it('refuses a credit note of another tenant or site', async () => {
    const db = fakeDb();
    db.creditNote.findFirst.mockResolvedValue(null);
    await expect(lock(db, 1)).rejects.toBeInstanceOf(NotFoundException);
  });
});
