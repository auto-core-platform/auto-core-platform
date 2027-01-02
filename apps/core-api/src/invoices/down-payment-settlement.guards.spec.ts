import { describe, expect, it, jest } from '@jest/globals';
import { InvoiceStatus, InvoiceTaxMode, Prisma } from '@prisma/client';
import { findCreditNoteReversalBlock } from '../credit-notes/credit-note-reversal.rules.js';
import { remainingMargin } from '../vehicle-stock/vehicle-sale-finalize.service.js';
import {
  applyDownPayments,
  assertDownPaymentNotDeducted,
} from './down-payment-settlement.js';

describe('down payment guards (AUT-3338)', () => {
  it('refuses to credit a down payment that a live final invoice deducts', async () => {
    const findFirst = jest.fn(async (_args: unknown) => ({ id: 'dp-1' }));

    await expect(
      assertDownPaymentNotDeducted(
        { invoiceDownPayment: { findFirst } } as never,
        'tenant-1',
        'inv-1',
      ),
    ).rejects.toMatchObject({
      response: { code: 'DOWN_PAYMENT_ALREADY_DEDUCTED' },
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          invoice_id: 'inv-1',
          settled_invoice: { fully_credited_at: null },
        },
      }),
    );
  });

  it('refuses to deduct a margin down payment from a standard invoice', async () => {
    const create = jest.fn();
    const tx = {
      invoiceDownPayment: {
        findMany: async () => [
          {
            invoice_id: 'inv-dp',
            invoice: {
              invoice_number: 'RE-1',
              customer_id: 'c-1',
              status: InvoiceStatus.PAID,
              tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
              credit_notes: [],
            },
          },
        ],
      },
      invoice: { updateMany: async () => ({ count: 1 }) },
      invoiceItem: { create },
    };

    await expect(
      applyDownPayments(tx as never, 'tenant-1', {
        source: { vehicle_sale_id: 'vs-1' },
        invoice: {
          id: 'inv-final',
          customer_id: 'c-1',
          tax_mode: InvoiceTaxMode.STANDARD,
          items: [],
        } as never,
      }),
    ).rejects.toMatchObject({ response: { code: 'DOWN_PAYMENT_MISMATCH' } });
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a final margin invoice whose VAT the down payments already exceed', () => {
    const deducted = { marginTax: new Prisma.Decimal('100.00') } as never;

    expect(() => remainingMargin({ margin_tax: '66.67' }, deducted)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'DOWN_PAYMENT_MISMATCH' }),
      }),
    );
    expect(remainingMargin({ margin_tax: '200.00' }, deducted)).toEqual({
      margin_tax: '100.00',
    });
  });

  it.each([
    ['the order has its final invoice', { id: 'inv-final' }, true],
    ['the order is not yet invoiced', null, false],
  ])(
    'reversing the credit of a down payment when %s',
    async (_name, final, blocked) => {
      const db = {
        invoiceDownPayment: {
          findFirst: async () => ({ sales_order_id: 'so-1' }),
        },
        invoice: { findFirst: async () => final },
      };

      const code = await findCreditNoteReversalBlock(
        db as never,
        {
          id: 'cn-1',
          status: 'FINALIZED',
          snapshot: {},
          credit_number: 'GS-1',
          billing_error: false,
          finalized_at: null,
          eInvoiceDocument: null,
        },
        { id: 'inv-dp', tenant_id: 'tenant-1' } as never,
      );

      expect(code === 'CREDIT_NOTE_REVERSAL_DOWN_PAYMENT_ORDER_INVOICED').toBe(
        blocked,
      );
    },
  );
});
