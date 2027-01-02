import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import type { RecordPurchaseInvoicePaymentDto } from './dto/purchase-invoice-payment.dto.js';
import { PurchaseInvoicePaymentService } from './purchase-invoice-payment.service.js';
import {
  asMember,
  inClosingUntil,
  refusedInClosing,
} from '../finance/closing-permission.spec.support.js';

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
      // Lock date check (AUT-4614): open unless a test sets a lock date.
      $queryRaw: jest.fn().mockResolvedValue([]),
      financeSettings: { findFirst: jest.fn().mockResolvedValue(null) },
      purchaseInvoiceLine: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: { findFirst: jest.fn().mockResolvedValue(null) },
      legalEntityFinanceSettings: { findFirst: jest.fn() },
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

    describe('bill marked "do not pay" (AUT-4911)', () => {
      const held = (amount: string | null, until: string | null = null) =>
        prisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
          ...invoice(),
          holds: [
            {
              reason: 'WRONG_PRICE',
              note: null,
              amount: amount && new Prisma.Decimal(amount),
              hold_until: until && new Date(`${until}T00:00:00.000Z`),
            },
          ],
        });
      const record = (dto: RecordPurchaseInvoicePaymentDto) =>
        service.record('t-1', 'u-1', 'inv-1', dto, false, NOW);
      const stored = () =>
        prisma.purchaseInvoicePayment.create.mock.calls[0][0].data;

      it.each([
        ['without a confirmation', { note: 'Überwiesen' }],
        ['without a note', { confirmHold: true }],
        ['with a blank note', { confirmHold: true, note: '  ' }],
      ])('refuses a payment %s', async (_, extra) => {
        held(null);
        await expect(record({ amount: 100, ...extra })).rejects.toMatchObject({
          response: { code: 'PURCHASE_PAYMENT_BILL_HELD' },
        });
        expect(prisma.purchaseInvoicePayment.create).not.toHaveBeenCalled();
      });

      it('records a confirmed payment as paid despite the mark', async () => {
        held(null);
        await record({ amount: 100, confirmHold: true, note: 'Überwiesen' });
        expect(stored()).toMatchObject({
          despite_hold: true,
          note: 'Überwiesen',
        });
      });

      it('takes the payable rest without a question, one cent more needs it', async () => {
        held('20.00');
        await expect(record({ amount: 80.01 })).rejects.toMatchObject({
          response: { code: 'PURCHASE_PAYMENT_BILL_HELD' },
        });
        await record({ amount: 80 });
        expect(stored()).toMatchObject({ despite_hold: false });
      });

      it('asks nothing after the last day of the mark, but on it', async () => {
        held(null, '2026-12-06');
        await expect(record({ amount: 100 })).rejects.toMatchObject({
          response: { code: 'PURCHASE_PAYMENT_BILL_HELD' },
        });
        held(null, '2026-12-05');
        await record({ amount: 100 });
        expect(stored()).toMatchObject({ despite_hold: false });
      });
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
        paid_at: new Date('2026-12-02T00:00:00.000Z'),
        cancelled_at: null,
      });

      await service.cancel(
        't-1',
        'u-1',
        'inv-1',
        'p-1',
        ' Fehlbuchung ',
        undefined,
        NOW,
      );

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

    it('refuses to cancel one payment of a debit over several bills (AUT-4617)', async () => {
      prisma.purchaseInvoicePayment.findFirst.mockResolvedValue({
        id: 'p-1',
        paid_at: new Date('2026-12-02T00:00:00.000Z'),
        cancelled_at: null,
        bank_transaction_id: 'tx-1',
      });
      prisma.purchaseInvoicePayment.count = jest.fn().mockResolvedValue(2);

      await expect(
        service.cancel('t-1', 'u-1', 'inv-1', 'p-1', 'x', undefined, NOW),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_PAYMENT_PART_OF_COLLECTIVE_DEBIT' },
      });
      expect(prisma.purchaseInvoicePayment.updateMany).not.toHaveBeenCalled();
    });

    it('scopes the payment lookup to tenant and bill', async () => {
      prisma.purchaseInvoicePayment.findFirst.mockResolvedValue(null);

      await expect(
        service.cancel('t-1', 'u-1', 'inv-1', 'p-9', 'x', undefined, NOW),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.purchaseInvoicePayment.findFirst).toHaveBeenCalledWith({
        where: { id: 'p-9', purchase_invoice_id: 'inv-1', tenant_id: 't-1' },
      });
    });

    it.each(['', '   ', undefined])(
      'rejects a blank reason %j and keeps the payment active',
      async (reason) => {
        await expect(
          service.cancel('t-1', 'u-1', 'inv-1', 'p-1', reason, undefined, NOW),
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
        service.cancel('t-1', 'u-1', 'inv-1', 'p-1', 'x', undefined, NOW),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('lock date (AUT-4614)', () => {
    // January is locked, today is 10 February.
    const TODAY = new Date('2027-02-10T09:00:00.000Z');
    const january = {
      ...invoice(),
      invoice_date: new Date('2027-01-05T00:00:00.000Z'),
      skonto_percent: null,
      skonto_deadline: null,
    };
    const locked = {
      status: 422,
      response: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2027-01-31' },
    };

    beforeEach(() => {
      prisma.financeSettings.findFirst.mockResolvedValue({
        lock_date: new Date('2027-01-31T00:00:00.000Z'),
      });
      prisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue(january);
      prisma.purchaseInvoicePayment.findFirst.mockResolvedValue({
        id: 'p-1',
        paid_at: new Date('2027-01-20T00:00:00.000Z'),
        cancelled_at: null,
      });
    });

    const pay = (paidAt: string | undefined, now = TODAY) =>
      service.record('t-1', 'u-1', 'inv-1', { amount: 10, paidAt }, false, now);
    const cancel = (cancelledOn?: string) =>
      service.cancel('t-1', 'u-1', 'inv-1', 'p-1', 'x', cancelledOn, TODAY);
    const storedCancelledAt = () =>
      prisma.purchaseInvoicePayment.updateMany.mock.calls[0][0].data
        .cancelled_at;

    it.each(['2027-01-30', '2027-01-31'])(
      'refuses a payment dated %s',
      async (paidAt) => {
        await expect(pay(paidAt)).rejects.toMatchObject(locked);
        expect(prisma.purchaseInvoicePayment.create).not.toHaveBeenCalled();
      },
    );

    it('takes and cancels a payment of a month in closing only with the permission (AUT-4900)', async () => {
      prisma.purchaseInvoice.findFirst.mockResolvedValue({
        legal_entity_id: 'le-1',
      });
      prisma.legalEntityFinanceSettings.findFirst.mockResolvedValue(
        inClosingUntil('2027-01-31'),
      );

      for (const attempt of [
        () => pay('2027-01-31'),
        () => cancel('2027-01-31'),
      ]) {
        await expect(asMember('SALES', attempt)).rejects.toMatchObject(
          refusedInClosing('2027-01-31'),
        );
      }
      expect(prisma.purchaseInvoicePayment.create).not.toHaveBeenCalled();
      expect(prisma.purchaseInvoicePayment.updateMany).not.toHaveBeenCalled();

      await asMember('ACCOUNTING', () => pay('2027-01-31'));
      await asMember('ACCOUNTING', () => cancel('2027-01-31'));
      expect(prisma.purchaseInvoicePayment.create).toHaveBeenCalledTimes(1);
      expect(prisma.purchaseInvoicePayment.updateMany).toHaveBeenCalledTimes(1);
    });

    it('accepts the day after the lock day', async () => {
      await pay('2027-02-01');
      expect(prisma.purchaseInvoicePayment.create).toHaveBeenCalledTimes(1);
    });

    it('dates a payment without a day by the company time zone, not UTC', async () => {
      // 1 February 00:30 in Vienna, still 31 January in UTC.
      await pay(undefined, new Date('2027-01-31T23:30:00.000Z'));
      const data = prisma.purchaseInvoicePayment.create.mock.calls[0][0].data;
      expect(data.paid_at.toISOString()).toBe('2027-02-01T00:00:00.000Z');
    });

    it('checks the lock date of the company of the bill', async () => {
      prisma.purchaseInvoice.findFirst.mockResolvedValue({
        legal_entity_id: 'le-2',
      });
      prisma.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: null,
      });
      await pay('2027-01-30');
      expect(prisma.legalEntityFinanceSettings.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 't-1', legal_entity_id: 'le-2' },
        }),
      );
      expect(prisma.purchaseInvoicePayment.create).toHaveBeenCalledTimes(1);
    });

    it('cancels a January payment today and dates it today', async () => {
      await cancel();
      expect(storedCancelledAt()).toBe(TODAY);
    });

    it('stores a chosen open day on that day', async () => {
      await cancel('2027-02-03');
      expect(storedCancelledAt().toISOString()).toBe(
        '2027-02-03T12:00:00.000Z',
      );
    });

    it('refuses a cancellation dated into the locked month', async () => {
      await expect(cancel('2027-01-31')).rejects.toMatchObject(locked);
      expect(prisma.purchaseInvoicePayment.updateMany).not.toHaveBeenCalled();
    });

    it.each(['2027-02-11', '2027-01-19', '2027-02-30', 'abc', ''])(
      'rejects the cancellation day %j',
      async (day) => {
        await expect(cancel(day)).rejects.toMatchObject({
          response: { code: 'PURCHASE_PAYMENT_CANCEL_DATE_INVALID' },
        });
        expect(prisma.purchaseInvoicePayment.updateMany).not.toHaveBeenCalled();
      },
    );
  });
});
