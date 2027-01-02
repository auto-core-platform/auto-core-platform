import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { TransferPaymentService } from './transfer-payment.service.js';
import {
  asMember,
  inClosingUntil,
  refusedInClosing,
} from '../finance/closing-permission.spec.support.js';

/** AUT-4237: a standing bad-debt write-off of this amount at 20 %. */
function badDebt(amount: string) {
  return {
    reason: 'INSOLVENCY',
    amount: new Prisma.Decimal(amount),
    reversed_on: null,
    tax_lines: [
      {
        rate: '20.00',
        gross: amount,
        net: new Prisma.Decimal(amount).div(1.2).toFixed(2),
        tax: new Prisma.Decimal(amount).div(6).toFixed(2),
        margin: false,
        allocation: null,
      },
    ],
  };
}

function invoice(
  status: string,
  gross = '100.00',
  paid: string[] = [],
  writeOffs: ReturnType<typeof badDebt>[] = [],
) {
  return {
    id: 'inv-1',
    status,
    date: new Date('2026-12-01'),
    date_day: new Date('2026-12-01'),
    legal_entity_id: 'le-1',
    site_id: 'site-1',
    total_gross: new Prisma.Decimal(gross),
    credit_notes: [],
    write_offs: writeOffs,
    payments: paid.map((amount, index) => ({
      id: `p${index}`,
      status: 'SETTLED',
      amount: new Prisma.Decimal(amount),
    })),
  };
}

function build(role: string, found: ReturnType<typeof invoice>) {
  const tx = {
    payment: {
      create: vi.fn().mockResolvedValue({ id: 'pay-1' }),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    invoice: {
      findFirst: vi.fn().mockResolvedValue(found),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: { create: vi.fn() },
    legalEntityFinanceSettings: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    invoiceWriteOff: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue(found.write_offs),
      create: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    creditNote: { findFirst: vi.fn().mockResolvedValue(null) },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'site-1', is_active: true }]),
    $executeRaw: vi.fn(),
  };
  const prisma = {
    ...tx,
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'u1' }) },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'm1' }) },
    siteMembership: { findFirst: vi.fn().mockResolvedValue({ id: 's1' }) },
    payment: {
      ...tx.payment,
      findFirst: vi.fn().mockResolvedValue(null),
    },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('t1'),
    getAuthenticatedUser: vi.fn().mockReturnValue({ role, userId: 'fb1' }),
  };
  const siteContext = { getSiteId: vi.fn().mockResolvedValue('site-1') };
  const settlement = { getSettlement: vi.fn().mockResolvedValue({}) };
  const service = new TransferPaymentService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    settlement as never,
  );
  return { service, tx, prisma };
}

const dto = (over: Record<string, unknown> = {}) => ({
  idempotencyKey: '5b8f5a5e-6d1f-4b54-8f0b-0a8f1f1f1f1f',
  bookingDate: viennaToday(),
  amount: '60.00',
  reference: 'Ref',
  ...over,
});

describe('TransferPaymentService (AUT-2640)', () => {
  it('rejects roles without bank access before touching any data', async () => {
    const { service, prisma } = build('SALES', invoice('ISSUED'));
    await expect(service.record('inv-1', dto())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.reverse('inv-1', 'p1', { reason: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a CANCELLED invoice with INVOICE_NOT_ISSUED and writes nothing', async () => {
    const { service, tx } = build('ACCOUNTING', invoice('CANCELLED'));
    await expect(service.record('inv-1', dto())).rejects.toMatchObject({
      response: { code: 'INVOICE_NOT_ISSUED' },
    });
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('books a transfer of a month in closing only with the permission (AUT-4900)', async () => {
    const day = viennaToday();
    const { service, tx } = build('ACCOUNTING', invoice('ISSUED'));
    tx.legalEntityFinanceSettings.findFirst.mockResolvedValue(
      inClosingUntil(day),
    );

    await expect(
      asMember('SALES', () => service.record('inv-1', dto())),
    ).rejects.toMatchObject(refusedInClosing(day));
    expect(tx.payment.create).not.toHaveBeenCalled();

    await asMember('ACCOUNTING', () => service.record('inv-1', dto()));
    expect(tx.payment.create).toHaveBeenCalledTimes(1);
  });

  it('AUT-4237: takes money for a written-off receivable and books its VAT again on the payment day', async () => {
    const { service, tx } = build(
      'ACCOUNTING',
      invoice('PAID', '120.00', [], [badDebt('120.00')]),
    );
    tx.payment.create.mockResolvedValue({
      id: 'pay-1',
      tenant_id: 't1',
      invoice_id: 'inv-1',
    });

    await service.record('inv-1', dto());

    const { data } = tx.invoiceWriteOff.create.mock.calls[0][0];
    expect(data).toMatchObject({
      reason: 'RECOVERY',
      payment_id: 'pay-1',
      booked_on: new Date(viennaToday()),
    });
    expect([data.amount, data.net, data.tax].map(String)).toEqual([
      '-60',
      '-50',
      '-10',
    ]);
    // Already PAID: no second status transition.
    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
  });

  it('AUT-4237: recovers only what exceeds the open amount', async () => {
    const { service, tx } = build(
      'ACCOUNTING',
      invoice('ISSUED', '120.00', [], [badDebt('72.00')]),
    );
    await service.record('inv-1', dto());
    const { data } = tx.invoiceWriteOff.create.mock.calls[0][0];
    expect(String(data.amount)).toBe('-12');
  });

  it('AUT-4237: refuses more than open and written off together', async () => {
    const { service, tx } = build(
      'ACCOUNTING',
      invoice('PAID', '50.00', [], [badDebt('50.00')]),
    );
    await expect(service.record('inv-1', dto())).rejects.toMatchObject({
      response: { code: 'TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING' },
    });
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('AUT-4237: reversing a transfer takes back its recovery and reopens a paid invoice', async () => {
    const { service, tx } = build(
      'ACCOUNTING',
      invoice('PAID', '60.00', [], [badDebt('60.00')]),
    );
    const day = viennaToday();
    tx.payment.findFirst.mockResolvedValue({
      id: 'pay-1',
      status: 'SETTLED',
      method: 'BANK_TRANSFER',
      amount: new Prisma.Decimal('60.00'),
      transfer_date: new Date(day),
      bank_transaction_id: null,
      bank_reopen_status: 'ISSUED',
    });
    const reverseWriteOff = tx.invoiceWriteOff.updateMany;

    await service.reverse('inv-1', 'pay-1', { reason: 'Falsch gebucht' });

    expect(reverseWriteOff).toHaveBeenCalledWith({
      where: {
        tenant_id: 't1',
        payment_id: { in: ['pay-1'] },
        reversed_on: null,
      },
      data: { reversed_on: new Date(day) },
    });
    expect(tx.invoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'ISSUED' } }),
    );
  });

  it('AUT-4237: paying the open rest of a partly written-off invoice marks it paid', async () => {
    const { service, tx } = build(
      'ACCOUNTING',
      invoice('ISSUED', '120.00', [], [badDebt('60.00')]),
    );
    await service.record('inv-1', dto());
    expect(tx.invoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'PAID' } }),
    );
    expect(tx.invoiceWriteOff.create).not.toHaveBeenCalled();
  });

  it('AUT-4237: a partial recovery keeps the status', async () => {
    const { service, tx } = build(
      'ACCOUNTING',
      invoice('ISSUED', '120.00', [], [badDebt('120.00')]),
    );
    await service.record('inv-1', dto());
    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
  });

  it('AUT-4237: refuses money for a written-off receivable dated before it became uncollectable', async () => {
    const { service, tx } = build(
      'ACCOUNTING',
      invoice('PAID', '120.00', [], [badDebt('120.00')]),
    );
    tx.invoiceWriteOff.findFirst.mockResolvedValue({
      uncollectible_on: new Date(viennaToday()),
    });
    const bookingDate = new Date(Date.parse(viennaToday()) - 86_400_000)
      .toISOString()
      .slice(0, 10);
    await expect(
      service.record('inv-1', dto({ bookingDate })),
    ).rejects.toMatchObject({
      response: { code: 'BAD_DEBT_PAYMENT_BEFORE_WRITE_OFF' },
    });
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  /** A settled transfer whose recovery was booked at noon of the given day. */
  function recovered(margin: boolean) {
    const built = build('ACCOUNTING', invoice('PAID', '120.00'));
    built.tx.payment.findFirst.mockResolvedValue({
      id: 'pay-1',
      status: 'SETTLED',
      method: 'BANK_TRANSFER',
      amount: new Prisma.Decimal('60.00'),
      transfer_date: new Date(viennaToday()),
      bank_transaction_id: null,
    });
    const row = {
      invoice_id: 'inv-1',
      createdAt: new Date('2026-12-02T12:00:00Z'),
      tax_lines: [{ ...badDebt('-60.00').tax_lines[0], margin }],
    };
    built.tx.invoiceWriteOff.findFirst.mockResolvedValue(row);
    return { ...built, row };
  }

  it('AUT-4237: takes a margin recovery back only after a later recovery or write-off', async () => {
    const { service, tx, row } = recovered(true);
    tx.invoiceWriteOff.findFirst
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce({ ...row, id: 'later' });
    await expect(
      service.reverse('inv-1', 'pay-1', { reason: 'Falsch gebucht' }),
    ).rejects.toMatchObject({
      response: { code: 'BAD_DEBT_NEWER_RECOVERY_FIRST' },
    });
    expect(tx.invoiceWriteOff.findFirst).toHaveBeenLastCalledWith({
      where: {
        tenant_id: 't1',
        reason: {
          in: [
            'INSOLVENCY',
            'SETTLEMENT_OR_JUDGEMENT',
            'OWN_WAIVER',
            'RECOVERY',
          ],
        },
        reversed_on: null,
        invoice_id: 'inv-1',
        createdAt: { gt: row.createdAt },
      },
      select: { id: true },
    });
    expect(tx.invoiceWriteOff.updateMany).not.toHaveBeenCalled();
  });

  it('AUT-4237: keeps a recovery that a later credit note builds on', async () => {
    const { service, tx, row } = recovered(false);
    tx.creditNote.findFirst.mockResolvedValue({ id: 'cn-1' });
    await expect(
      service.reverse('inv-1', 'pay-1', { reason: 'Falsch gebucht' }),
    ).rejects.toMatchObject({
      response: { code: 'BAD_DEBT_RECOVERY_CREDITED' },
    });
    expect(tx.creditNote.findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: 't1',
        original_invoice_id: 'inv-1',
        status: 'FINALIZED',
        finalized_at: { gt: row.createdAt },
      },
      select: { id: true },
    });
    expect(tx.invoiceWriteOff.updateMany).not.toHaveBeenCalled();
  });

  it('AUT-4237: reverses a recovery without a later credit note', async () => {
    const { service, tx } = recovered(false);
    await service.reverse('inv-1', 'pay-1', { reason: 'Falsch gebucht' });
    expect(tx.invoiceWriteOff.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { reversed_on: expect.any(Date) },
      }),
    );
  });
});
