import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { CreditPayoutWayService } from './credit-payout-way.service.js';
import { CustomerCreditMovementService } from './customer-credit-movement.service.js';
import {
  asMember,
  inClosingUntil,
  refusedInClosing,
} from '../finance/closing-permission.spec.support.js';

type Inv = ReturnType<typeof invoice>;

function invoice(
  id: string,
  over: Partial<{
    status: string;
    gross: string;
    paid: string[];
    customer_id: string;
    legal_entity_id: string;
  }> = {},
) {
  return {
    id,
    status: over.status ?? 'PAID',
    invoice_number: `RE-${id}`,
    due_date: new Date('2026-12-30'),
    customer_id: over.customer_id ?? 'c1',
    legal_entity_id: over.legal_entity_id ?? 'le-1',
    site_id: 'site-1',
    total_gross: new Prisma.Decimal(over.gross ?? '100.00'),
    credit_notes: [],
    payments: (over.paid ?? ['100.00']).map((amount, index) => ({
      id: `p-${id}-${index}`,
      status: 'SETTLED',
      amount: new Prisma.Decimal(amount),
    })),
  };
}

function build(
  role: string,
  invoices: Inv[],
  paymentRow?: Record<string, unknown>,
) {
  const tx = {
    payment: {
      create: vi.fn().mockResolvedValue({ id: 'pay-1' }),
      findFirst: vi.fn().mockResolvedValue(paymentRow ?? null),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    invoice: {
      findFirst: vi.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(invoices.find((row) => row.id === where.id) ?? null),
      ),
      findMany: vi.fn().mockResolvedValue(invoices.slice(1)),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: { create: vi.fn() },
    legalEntity: { findFirst: vi.fn().mockResolvedValue(null) },
    legalEntityFinanceSettings: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'site-1', is_active: true }]),
    $executeRaw: vi.fn(),
  };
  const prisma = {
    ...tx,
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'u1' }) },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'm1' }) },
    siteMembership: { findFirst: vi.fn().mockResolvedValue({ id: 's1' }) },
    payment: { ...tx.payment, findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('t1'),
    getAuthenticatedUser: vi.fn().mockReturnValue({ role, userId: 'fb1' }),
  };
  const siteContext = { getSiteId: vi.fn().mockResolvedValue('site-1') };
  const settlement = { getSettlement: vi.fn().mockResolvedValue({}) };
  const service = new CustomerCreditMovementService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    settlement as never,
    new CreditPayoutWayService(prisma as never),
    {} as never,
  );
  return { service, tx, prisma };
}

const KEY = '5b8f5a5e-6d1f-4b54-8f0b-0a8f1f1f1f1f';
const payoutDto = (amount = '40.00') => ({
  idempotencyKey: KEY,
  bookingDate: viennaToday(),
  amount,
  reference: 'Rueckzahlung',
  payoutWay: 'BANK_TRANSFER' as const,
});
const offsetDto = (amount = '40.00', targetInvoiceId = 'inv-b') => ({
  idempotencyKey: KEY,
  bookingDate: viennaToday(),
  amount,
  targetInvoiceId,
});

// Source: 140 paid on a 100 invoice = 40 credit.
const source = () => invoice('inv-a', { paid: ['140.00'] });
const open = (over: Parameters<typeof invoice>[1] = {}) =>
  invoice('inv-b', { status: 'ISSUED', paid: [], gross: '100.00', ...over });

describe('CustomerCreditMovementService (AUT-2945)', () => {
  it('rejects roles without bank access before touching any data', async () => {
    const { service, prisma } = build('SALES', [source(), open()]);
    await expect(service.payout('inv-a', payoutDto())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.offset('inv-a', offsetDto())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.reverse('inv-a', 'p1', { reason: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.offsetCandidates('inv-a')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('books a full payout as a negative payment row', async () => {
    const { service, tx } = build('ACCOUNTING', [source()]);
    await service.payout('inv-a', payoutDto('40.00'));
    expect(tx.payment.create).toHaveBeenCalledTimes(1);
    const data = tx.payment.create.mock.calls[0][0].data;
    expect(data.method).toBe('CREDIT_REFUND');
    expect(data.status).toBe('SETTLED');
    expect(data.amount.toFixed(2)).toBe('-40.00');
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('books a partial payout', async () => {
    const { service, tx } = build('ACCOUNTING', [source()]);
    await service.payout('inv-a', payoutDto('15.50'));
    expect(tx.payment.create.mock.calls[0][0].data.amount.toFixed(2)).toBe(
      '-15.50',
    );
  });

  it('never pays out more than the credit (second booking sees the first)', async () => {
    const afterFirst = invoice('inv-a', { paid: ['140.00', '-40.00'] });
    const { service, tx } = build('ACCOUNTING', [afterFirst]);
    await expect(
      service.payout('inv-a', payoutDto('0.01')),
    ).rejects.toMatchObject({
      response: { code: 'CREDIT_NOT_AVAILABLE' },
    });
    const { service: second, tx: tx2 } = build('ACCOUNTING', [source()]);
    await expect(
      second.payout('inv-a', payoutDto('40.01')),
    ).rejects.toMatchObject({
      response: { code: 'CREDIT_AMOUNT_EXCEEDS_CREDIT' },
    });
    expect(tx.payment.create).not.toHaveBeenCalled();
    expect(tx2.payment.create).not.toHaveBeenCalled();
  });

  it('rejects a zero amount and a future date', async () => {
    const { service } = build('ACCOUNTING', [source()]);
    await expect(
      service.payout('inv-a', payoutDto('0.00')),
    ).rejects.toMatchObject({
      response: { code: 'TRANSFER_AMOUNT_INVALID' },
    });
    await expect(
      service.payout('inv-a', { ...payoutDto(), bookingDate: '2999-01-01' }),
    ).rejects.toMatchObject({ response: { code: 'TRANSFER_DATE_IN_FUTURE' } });
  });

  it('offsets: credit and open amount drop by the same amount and the target closes', async () => {
    const { service, tx } = build('ACCOUNTING', [source(), open()]);
    await service.offset('inv-a', offsetDto('40.00'));
    const rows = tx.payment.create.mock.calls.map((call) => call[0].data);
    expect(rows).toHaveLength(2);
    expect(rows[0].invoice_id).toBe('inv-a');
    expect(rows[0].amount.toFixed(2)).toBe('-40.00');
    expect(rows[1].invoice_id).toBe('inv-b');
    expect(rows[1].amount.toFixed(2)).toBe('40.00');
    expect(rows[0].credit_offset_group_id).toBe(rows[1].credit_offset_group_id);
    // Open 100, offset 40: stays open.
    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
  });

  it('closes the target when the offset covers its open amount', async () => {
    const { service, tx } = build('ACCOUNTING', [
      source(),
      open({ gross: '40.00' }),
    ]);
    await service.offset('inv-a', offsetDto('40.00'));
    expect(tx.invoice.updateMany).toHaveBeenCalledTimes(1);
  });

  it('refuses another customer, another legal entity, itself and a larger amount', async () => {
    for (const target of [
      open({ customer_id: 'c2' }),
      open({ legal_entity_id: 'le-2' }),
    ]) {
      const { service, tx } = build('ACCOUNTING', [source(), target]);
      await expect(service.offset('inv-a', offsetDto())).rejects.toMatchObject({
        response: { code: 'CREDIT_OFFSET_TARGET_INVALID' },
      });
      expect(tx.payment.create).not.toHaveBeenCalled();
    }
    const { service } = build('ACCOUNTING', [source(), open()]);
    await expect(
      service.offset('inv-a', offsetDto('40.00', 'inv-a')),
    ).rejects.toMatchObject({
      response: { code: 'CREDIT_OFFSET_TARGET_INVALID' },
    });
    await expect(
      service.offset('inv-a', offsetDto('50.00')),
    ).rejects.toMatchObject({
      response: { code: 'CREDIT_AMOUNT_EXCEEDS_CREDIT' },
    });
    const small = build('ACCOUNTING', [
      invoice('inv-a', { paid: ['300.00'] }),
      open({ gross: '30.00' }),
    ]);
    await expect(
      small.service.offset('inv-a', offsetDto('40.00')),
    ).rejects.toMatchObject({
      response: { code: 'TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING' },
    });
  });

  it('lists only open invoices of the customer, with the amount to suggest', async () => {
    const { service } = build('ACCOUNTING', [source(), open()]);
    await expect(service.offsetCandidates('inv-a')).resolves.toEqual([
      expect.objectContaining({
        invoiceId: 'inv-b',
        outstanding: '100.00',
        suggestedAmount: '40.00',
      }),
    ]);
    const none = build('ACCOUNTING', [invoice('inv-a'), open()]);
    await expect(none.service.offsetCandidates('inv-a')).resolves.toEqual([]);
  });

  it('reverses a payout with a reason and rejects other payments', async () => {
    const row = {
      id: 'pay-1',
      method: 'CREDIT_REFUND',
      status: 'SETTLED',
      amount: new Prisma.Decimal('-40.00'),
      credit_offset_group_id: null,
      transfer_date: new Date(),
      createdAt: new Date(),
    };
    const { service, tx } = build('ACCOUNTING', [source()], row);
    await service.reverse('inv-a', 'pay-1', { reason: 'Irrtum' });
    expect(tx.payment.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'REVERSED',
      reversal_reason: 'Irrtum',
    });
    const other = build('ACCOUNTING', [source()], { ...row, method: 'CASH' });
    await expect(
      other.service.reverse('inv-a', 'pay-1', { reason: 'x' }),
    ).rejects.toMatchObject({
      response: { code: 'CREDIT_MOVEMENT_NOT_REVERSIBLE' },
    });
  });

  it('reverses both rows of an offset and reopens the closed target', async () => {
    const group = 'g1';
    const out = {
      id: 'pay-out',
      invoice_id: 'inv-a',
      method: 'CREDIT_OFFSET',
      status: 'SETTLED',
      amount: new Prisma.Decimal('-40.00'),
      credit_offset_group_id: group,
      bank_reopen_status: null,
      transfer_date: new Date(),
      createdAt: new Date(),
    };
    const into = {
      ...out,
      id: 'pay-in',
      invoice_id: 'inv-b',
      amount: new Prisma.Decimal('40.00'),
      bank_reopen_status: 'ISSUED',
    };
    // Target after the reversal: paid 0 again, status still PAID.
    const { service, tx } = build(
      'ACCOUNTING',
      [source(), open({ status: 'PAID', gross: '40.00' })],
      out,
    );
    tx.payment.findMany.mockResolvedValue([out, into]);
    tx.payment.updateMany.mockResolvedValue({ count: 2 });
    await service.reverse('inv-a', 'pay-out', { reason: 'Irrtum' });
    expect(tx.payment.updateMany.mock.calls[0][0].where.id.in).toEqual([
      'pay-out',
      'pay-in',
    ]);
    expect(tx.invoice.updateMany).toHaveBeenCalledTimes(1);
  });

  it('rejects an already reversed booking when the row count differs', async () => {
    const row = {
      id: 'pay-1',
      method: 'CREDIT_REFUND',
      status: 'SETTLED',
      amount: new Prisma.Decimal('-40.00'),
      credit_offset_group_id: null,
      transfer_date: new Date(),
      createdAt: new Date(),
    };
    const { service, tx } = build('ACCOUNTING', [source()], row);
    tx.payment.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.reverse('inv-a', 'pay-1', { reason: 'x' }),
    ).rejects.toMatchObject({
      response: { code: 'CREDIT_MOVEMENT_NOT_REVERSIBLE' },
    });
  });

  it.each(['payout', 'offset'] as const)(
    'books a credit %s of a month in closing only with the permission (AUT-4900)',
    async (kind) => {
      const day = viennaToday();
      const { service, tx } = build('ACCOUNTING', [source(), open()]);
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue(
        inClosingUntil(day),
      );
      const book = () =>
        kind === 'payout'
          ? service.payout('inv-a', payoutDto())
          : service.offset('inv-a', offsetDto());

      await expect(asMember('SALES', book)).rejects.toMatchObject(
        refusedInClosing(day),
      );
      expect(tx.payment.create).not.toHaveBeenCalled();

      await asMember('ACCOUNTING', book);
      expect(tx.payment.create.mock.calls[0][0].data).toMatchObject({
        transfer_date: new Date(`${day}T00:00:00.000Z`),
      });
    },
  );
});
