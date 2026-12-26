import { Prisma, type BankTransaction } from '@prisma/client';

import type { AuditService } from '../audit/audit.service.js';
import { BankCollectiveService } from './bank-collective.service.js';

const DAY = new Date(new Date().toISOString().slice(0, 10));
const d = (value: number) => new Prisma.Decimal(value);

/** A bill of 120 with 48 complained goods, paid by a debit of 72 that deducts a credit of 48. */
function database() {
  const line = {
    id: 'line',
    purchase_order_item_id: 'item',
    complaint_quantity: d(4),
    cancelled_quantity: d(0),
    released_quantity: d(0),
    expected_credit: d(48),
  };
  const credit = {
    id: 'credit',
    vendor_id: 'vendor',
    legal_entity_id: 'le',
    credit_number: 'GS-1',
    remaining_amount: d(48),
  };
  const bill = {
    id: 'bill',
    vendor_id: 'vendor',
    legal_entity_id: 'le',
    status: 'POSTED',
    total_amount: d(120),
    skonto_percent: null,
    skonto_deadline: null,
    reverses_invoice_id: null,
    reversals: [],
    payments: [],
  };
  const orderItemUpdate = jest.fn().mockResolvedValue({ count: 1 });
  const any = () => jest.fn().mockResolvedValue({ count: 1 });
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    vendorCreditNote: {
      updateMany: any(),
      findMany: jest.fn().mockResolvedValue([credit]),
    },
    purchaseInvoice: {
      updateMany: any(),
      findMany: jest.fn().mockResolvedValue([bill]),
      findFirst: jest.fn().mockResolvedValue({ legal_entity_id: 'le' }),
      findFirstOrThrow: jest.fn().mockResolvedValue({
        id: 'bill',
        lines: [line],
        vendorCreditNotes: [],
        payments: [
          {
            amount: d(48),
            cancelled_at: null,
            vendor_credit_note: { purchase_invoice_id: null },
          },
        ],
      }),
    },
    purchaseInvoicePayment: { createMany: any() },
    purchaseInvoiceLine: {
      findMany: jest.fn().mockResolvedValue([line]),
      updateMany: any(),
    },
    purchaseOrderItem: { updateMany: orderItemUpdate },
    financeSettings: {
      upsert: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    legalEntityFinanceSettings: {
      upsert: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };
  return { tx, orderItemUpdate };
}

describe('BankCollectiveService.book with a deducted credit (AUT-4594)', () => {
  it('gives the complained pieces back to the order line', async () => {
    const { tx, orderItemUpdate } = database();
    const service = new BankCollectiveService({} as AuditService);
    const transfer = {
      id: 'tr',
      legal_entity_id: 'le',
      booking_date: DAY,
      amount: d(72),
    } as unknown as BankTransaction;

    await service.book(
      {
        tx: tx as unknown as Prisma.TransactionClient,
        transfer,
        access: { tenantId: 't', userId: 'u' },
      },
      {
        vendorId: 'vendor',
        expectedVersion: 1,
        bills: [{ invoiceId: 'bill', openAmount: 120 }],
        credits: [{ creditNoteId: 'credit', remainingAmount: 48 }],
      } as never,
      false,
    );

    expect(
      orderItemUpdate.mock.calls[0][0].data.quantity_invoiced.decrement.toString(),
    ).toBe('4');
  });
});
