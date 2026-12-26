import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import type { RecordPurchaseInvoicePaymentDto } from './dto/purchase-invoice-payment.dto.js';
import { PurchaseInvoicePaymentService } from './purchase-invoice-payment.service.js';

const NOW = new Date('2026-12-06T10:00:00.000Z');

describe('PurchaseInvoicePaymentService', () => {
  let service: PurchaseInvoicePaymentService;
  let prisma: any;
  let audit: any;

  const invoice = (payments: any[] = []) => ({
    id: 'inv-1',
    total_amount: new Prisma.Decimal('100.00'),
    invoice_date: new Date('2026-12-01T00:00:00.000Z'),
    skonto_percent: new Prisma.Decimal('2.00'),
    skonto_deadline: new Date('2026-12-24T00:00:00.000Z'),
    payments,
  });

  beforeEach(() => {
    prisma = {
      $transaction: jest
        .fn()
        .mockImplementation((cb: (tx: any) => any) => cb(prisma)),
      purchaseInvoice: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn(),
        findFirstOrThrow: jest.fn().mockResolvedValue(invoice()),
      },
      purchaseInvoicePayment: {
        create: jest.fn(),
        findFirst: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    audit = { recordTenantMutation: jest.fn().mockResolvedValue(undefined) };
    service = new PurchaseInvoicePaymentService(prisma, audit);
  });

  describe('record', () => {
    describe('Skonto, amount and date integrity (AUT-2573)', () => {
      const reject = async (dto: any, canOverride = false, code?: string) => {
        const promise = service.record(
          't-1',
          'u-1',
          'inv-1',
          dto,
          canOverride,
          NOW,
        );
        await expect(promise).rejects.toMatchObject({
          response: { code },
        });
        expect(prisma.purchaseInvoicePayment.create).not.toHaveBeenCalled();
      };

      it('accepts the allowed Skonto maximum (2 % of 100 = 2.00)', async () => {
        await service.record(
          't-1',
          'u-1',
          'inv-1',
          { amount: 98, discountAmount: 2 },
          false,
          NOW,
        );
        expect(prisma.purchaseInvoicePayment.create).toHaveBeenCalledTimes(1);
        expect(audit.recordTenantMutation).not.toHaveBeenCalled();
      });

      it('accepts one cent of rounding slack, rejects 0.02 above', async () => {
        await service.record(
          't-1',
          'u-1',
          'inv-1',
          { amount: 50, discountAmount: 2.01 },
          false,
          NOW,
        );
        expect(prisma.purchaseInvoicePayment.create).toHaveBeenCalledTimes(1);
        prisma.purchaseInvoicePayment.create.mockClear();
        await reject(
          { amount: 50, discountAmount: 2.02 },
          false,
          'PURCHASE_PAYMENT_SKONTO_NOT_ALLOWED',
        );
      });

      it('rejects a Skonto above the rate with 409 and the own code', async () => {
        await expect(
          service.record(
            't-1',
            'u-1',
            'inv-1',
            { amount: 40, discountAmount: 50 },
            false,
            NOW,
          ),
        ).rejects.toMatchObject({
          status: 409,
          response: { code: 'PURCHASE_PAYMENT_SKONTO_NOT_ALLOWED' },
        });
      });

      it('rejects Skonto after the deadline', async () => {
        const late = new Date('2026-12-30T10:00:00.000Z');
        await expect(
          service.record(
            't-1',
            'u-1',
            'inv-1',
            { amount: 98, discountAmount: 2 },
            false,
            late,
          ),
        ).rejects.toMatchObject({
          response: { code: 'PURCHASE_PAYMENT_SKONTO_NOT_ALLOWED' },
        });
      });

      it('rejects any Skonto on a bill without Skonto terms', async () => {
        prisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
          ...invoice(),
          skonto_percent: null,
          skonto_deadline: null,
        });
        await reject(
          { amount: 90, discountAmount: 1 },
          false,
          'PURCHASE_PAYMENT_SKONTO_NOT_ALLOWED',
        );
      });

      it('counts earlier active Skonto against the maximum', async () => {
        prisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue(
          invoice([
            { amount: '48.00', discount_amount: '2.00', cancelled_at: null },
          ]),
        );
        await reject(
          { amount: 40, discountAmount: 1 },
          false,
          'PURCHASE_PAYMENT_SKONTO_NOT_ALLOWED',
        );
      });

      it('lets a user with the permission deviate with a note and audits it', async () => {
        await service.record(
          't-1',
          'u-1',
          'inv-1',
          { amount: 50, discountAmount: 50, note: ' Kulanz vereinbart ' },
          true,
          NOW,
        );
        expect(prisma.purchaseInvoicePayment.create).toHaveBeenCalledTimes(1);
        const audited = audit.recordTenantMutation.mock.calls[0][0];
        expect(audited.entityType).toBe('PurchaseInvoice');
        expect(audited.entityId).toBe('inv-1');
        expect(audited.after).toEqual({
          skonto_applied: '50.00',
          note: 'Kulanz vereinbart',
        });
        expect(audited.diff.skonto).toEqual({ before: '2.01', after: '50.00' });
      });

      it('requires a note for a deviation, even with the permission', async () => {
        await reject(
          { amount: 50, discountAmount: 50 },
          true,
          'PURCHASE_PAYMENT_SKONTO_NOTE_REQUIRED',
        );
        await reject(
          { amount: 50, discountAmount: 50, note: '   ' },
          true,
          'PURCHASE_PAYMENT_SKONTO_NOTE_REQUIRED',
        );
        expect(audit.recordTenantMutation).not.toHaveBeenCalled();
      });

      it('rejects amount 0 with Skonto equal to the open amount; the bill stays POSTED', async () => {
        await reject(
          { amount: 0, discountAmount: 100 },
          true,
          'PURCHASE_PAYMENT_AMOUNT_INVALID',
        );
        expect(prisma.purchaseInvoice.updateMany).toHaveBeenCalledTimes(1);
      });

      it('rejects a negative total and never marks it PAID', async () => {
        prisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
          ...invoice(),
          total_amount: new Prisma.Decimal('-36.00'),
        });
        await reject({}, false, 'PURCHASE_PAYMENT_AMOUNT_INVALID');
        expect(prisma.purchaseInvoice.updateMany).toHaveBeenCalledTimes(1);
      });

      it('rejects a payment date before the invoice date and accepts the same day', async () => {
        await reject(
          { amount: 10, paidAt: '2026-11-30' },
          false,
          'PURCHASE_PAYMENT_DATE_INVALID',
        );
        await service.record(
          't-1',
          'u-1',
          'inv-1',
          { amount: 10, paidAt: '2026-12-01' },
          false,
          NOW,
        );
        expect(prisma.purchaseInvoicePayment.create).toHaveBeenCalledTimes(1);
      });
    });

    it.each([
      ['missing', {}],
      ['null', { amount: null }],
    ])(
      'rejects pay without an amount (%s) on a positive bill',
      async (_label, dto: { amount?: number | null }) => {
        await expect(
          service.record(
            't-1',
            'u-1',
            'inv-1',
            dto as RecordPurchaseInvoicePaymentDto,
            false,
            NOW,
          ),
        ).rejects.toMatchObject({
          response: { code: 'PURCHASE_PAYMENT_AMOUNT_INVALID' },
        });
        expect(prisma.purchaseInvoicePayment.create).not.toHaveBeenCalled();
        // Only the lock write happened: the bill was not marked PAID.
        expect(prisma.purchaseInvoice.updateMany).toHaveBeenCalledTimes(1);
      },
    );

    it('defaults to today and marks the bill PAID when the full amount is sent', async () => {
      await service.record('t-1', 'u-1', 'inv-1', { amount: 100 }, false, NOW);

      const data = prisma.purchaseInvoicePayment.create.mock.calls[0][0].data;
      expect(data.tenant_id).toBe('t-1');
      expect(data.recorded_by_user_id).toBe('u-1');
      expect(data.paid_at.toISOString()).toBe('2026-12-06T00:00:00.000Z');
      expect(data.amount.toFixed(2)).toBe('100.00');
      expect(prisma.purchaseInvoice.updateMany).toHaveBeenLastCalledWith({
        where: {
          id: 'inv-1',
          tenant_id: 't-1',
          status: PurchaseInvoiceStatus.POSTED,
        },
        data: { status: PurchaseInvoiceStatus.PAID },
      });
    });

    it('keeps the bill POSTED on a partial payment', async () => {
      await service.record('t-1', 'u-1', 'inv-1', { amount: 40 }, false, NOW);

      const data = prisma.purchaseInvoicePayment.create.mock.calls[0][0].data;
      expect(data.amount.toFixed(2)).toBe('40.00');
      expect(data.discount_amount.toFixed(2)).toBe('0.00');
      expect(prisma.purchaseInvoice.updateMany).toHaveBeenCalledTimes(1);
    });

    it('settles the bill with payment plus Skonto', async () => {
      await service.record(
        't-1',
        'u-1',
        'inv-1',
        { amount: 98, discountAmount: 2 },
        false,
        NOW,
      );

      expect(prisma.purchaseInvoice.updateMany).toHaveBeenCalledTimes(2);
    });

    it('subtracts earlier active payments from the open amount', async () => {
      prisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue(
        invoice([
          { amount: '60.00', discount_amount: '0.00', cancelled_at: null },
        ]),
      );

      await expect(
        service.record('t-1', 'u-1', 'inv-1', { amount: 50 }, false, NOW),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_PAYMENT_EXCEEDS_OPEN_AMOUNT' },
      });
      await service.record('t-1', 'u-1', 'inv-1', { amount: 40 }, false, NOW);
      expect(prisma.purchaseInvoicePayment.create).toHaveBeenCalledTimes(1);
    });

    it('never settles a 0 € bill without a payment (AUT-2571)', async () => {
      prisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        ...invoice(),
        total_amount: new Prisma.Decimal('0.00'),
      });

      await expect(
        service.record('t-1', 'u-1', 'inv-1', {}, false, NOW),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_PAYMENT_AMOUNT_INVALID' },
      });
      expect(prisma.purchaseInvoicePayment.create).not.toHaveBeenCalled();
      expect(prisma.purchaseInvoice.updateMany).toHaveBeenCalledTimes(1); // only the touch-lock, never PAID
      expect(prisma.purchaseInvoice.updateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: PurchaseInvoiceStatus.PAID },
        }),
      );
    });

    it('rejects a zero amount', async () => {
      await expect(
        service.record('t-1', 'u-1', 'inv-1', { amount: 0 }, false, NOW),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_PAYMENT_AMOUNT_INVALID' },
      });
    });

    it('rejects a negative amount, also when Skonto would make the sum positive', async () => {
      await expect(
        service.record('t-1', 'u-1', 'inv-1', { amount: -5 }, false, NOW),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_PAYMENT_AMOUNT_INVALID' },
      });
      await expect(
        service.record(
          't-1',
          'u-1',
          'inv-1',
          { amount: -5, discountAmount: 10 },
          false,
          NOW,
        ),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_PAYMENT_AMOUNT_INVALID' },
      });
    });

    it.each([
      'abc',
      '2026-12-06abc',
      '2026-12-06T99:99',
      '2026-02-31',
      '',
      '+2026-12-06',
      '2026-W49-1',
      '2026-340',
      '20261206',
      '2026-12',
    ])('rejects an invalid payment date %j', async (paidAt) => {
      await expect(
        service.record(
          't-1',
          'u-1',
          'inv-1',
          { amount: 10, paidAt },
          false,
          NOW,
        ),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_PAYMENT_DATE_INVALID' },
      });
    });

    it('rejects a payment date in the future', async () => {
      await expect(
        service.record(
          't-1',
          'u-1',
          'inv-1',
          { amount: 10, paidAt: '2026-12-08' },
          false,
          NOW,
        ),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_PAYMENT_DATE_INVALID' },
      });
    });

    it('rejects a bill that is not POSTED', async () => {
      prisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });
      prisma.purchaseInvoice.findFirst.mockResolvedValue({ id: 'inv-1' });

      await expect(
        service.record('t-1', 'u-1', 'inv-1', {}, false, NOW),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_PAYMENT_INVOICE_NOT_PAYABLE' },
      });
    });

    it('only locks a bill without an active counter-entry, so it takes no payment (AUT-2878)', async () => {
      prisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });
      prisma.purchaseInvoice.findFirst.mockResolvedValue({ id: 'inv-1' });

      await expect(
        service.record('t-1', 'u-1', 'inv-1', {}, false, NOW),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_PAYMENT_INVOICE_NOT_PAYABLE' },
      });
      expect(prisma.purchaseInvoice.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            reverses_invoice_id: null,
            reversals: { none: { status: { not: 'CANCELLED' } } },
          }),
        }),
      );
    });

    it('returns not found for a bill of another tenant', async () => {
      prisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });
      prisma.purchaseInvoice.findFirst.mockResolvedValue(null);

      await expect(
        service.record('t-1', 'u-1', 'inv-1', {}, false, NOW),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('cancel', () => {
    it('cancels with reason and reopens a PAID bill', async () => {
      prisma.purchaseInvoicePayment.findFirst.mockResolvedValue({
        id: 'p-1',
        cancelled_at: null,
      });

      await service.cancel('t-1', 'u-1', 'inv-1', 'p-1', ' Fehlbuchung ', NOW);

      expect(prisma.purchaseInvoicePayment.updateMany).toHaveBeenCalledWith({
        where: { id: 'p-1', tenant_id: 't-1', cancelled_at: null },
        data: {
          cancelled_at: NOW,
          cancelled_by_user_id: 'u-1',
          cancel_reason: 'Fehlbuchung',
        },
      });
      expect(prisma.purchaseInvoice.updateMany).toHaveBeenCalledWith({
        where: { id: 'inv-1', tenant_id: 't-1' },
        data: { updatedAt: NOW },
      });
      expect(prisma.purchaseInvoice.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'inv-1',
          tenant_id: 't-1',
          status: PurchaseInvoiceStatus.PAID,
        },
        data: { status: PurchaseInvoiceStatus.POSTED },
      });
    });

    it('scopes the payment lookup to tenant and bill', async () => {
      prisma.purchaseInvoicePayment.findFirst.mockResolvedValue(null);

      await expect(
        service.cancel('t-1', 'u-1', 'inv-1', 'p-9', 'x', NOW),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.purchaseInvoicePayment.findFirst).toHaveBeenCalledWith({
        where: { id: 'p-9', purchase_invoice_id: 'inv-1', tenant_id: 't-1' },
      });
    });

    it.each(['', '   ', undefined])(
      'rejects a blank reason %j and keeps the payment active',
      async (reason) => {
        await expect(
          service.cancel('t-1', 'u-1', 'inv-1', 'p-1', reason, NOW),
        ).rejects.toMatchObject({
          response: { code: 'PURCHASE_PAYMENT_CANCEL_REASON_REQUIRED' },
        });
        expect(prisma.purchaseInvoicePayment.updateMany).not.toHaveBeenCalled();
      },
    );

    it('rejects an already cancelled payment', async () => {
      prisma.purchaseInvoicePayment.findFirst.mockResolvedValue({
        id: 'p-1',
        cancelled_at: NOW,
      });

      await expect(
        service.cancel('t-1', 'u-1', 'inv-1', 'p-1', 'x', NOW),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
