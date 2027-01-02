import { describe, expect, it, vi, type Mock } from 'vitest';
import { Prisma } from '@prisma/client';
import type { BankTransaction } from '@prisma/client';
import {
  findPaymentsWithRecordedTransfer,
  hasRecordedTransferOfAmount,
  loadRecordedTransfers,
  recordedTransferWhere,
} from './bank-recorded-transfers.js';

const transfer = (reference: string | null) =>
  ({
    id: 'bt1',
    tenant_id: 't1',
    legal_entity_id: 'le1',
    reference_text: reference,
    amount: new Prisma.Decimal('400.00'),
  }) as unknown as BankTransaction;

describe('recordedTransferWhere', () => {
  it('scopes to tenant, entity and sites and only unlinked manual transfers', () => {
    expect(recordedTransferWhere(transfer(null), ['s1'])).toEqual({
      tenant_id: 't1',
      legal_entity_id: 'le1',
      site_id: { in: ['s1'] },
      method: 'BANK_TRANSFER',
      status: 'SETTLED',
      bank_transaction_id: null,
      transfer_date: { not: null },
    });
  });
});

describe('loadRecordedTransfers', () => {
  it('skips the lookup when the reference names no invoice', async () => {
    const findMany = vi.fn();
    const db = { payment: { findMany } } as never;
    await expect(
      loadRecordedTransfers(db, {
        transfer: transfer('Miete Dezember'),
        siteIds: ['s1'],
      }),
    ).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('matches the amount and the named invoice, always with the tenant', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'p1',
        invoice_id: 'i1',
        amount: new Prisma.Decimal('400'),
        transfer_date: new Date('2026-11-03T00:00:00Z'),
        invoice: { invoice_number: 'RE-2026-0036' },
      },
    ]);
    const db = { payment: { findMany } } as never;
    const result = await loadRecordedTransfers(db, {
      transfer: transfer('RE-2026-0036'),
      siteIds: ['s1'],
    });
    expect(result).toEqual([
      {
        paymentId: 'p1',
        invoiceId: 'i1',
        invoiceNumber: 'RE-2026-0036',
        amount: '400.00',
        transferDate: '2026-11-03',
      },
    ]);
    const where = findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      tenant_id: 't1',
      amount: new Prisma.Decimal('400.00'),
      bank_transaction_id: null,
      invoice: { tenant_id: 't1', invoice_number: { in: expect.any(Array) } },
    });
  });
});

describe('hasRecordedTransferOfAmount', () => {
  it.each([
    [{ id: 'p1' }, true],
    [null, false],
  ])('reports %j as %s', async (row, expected) => {
    const findFirst = vi.fn().mockResolvedValue(row);
    const db = { payment: { findFirst } } as never;
    await expect(
      hasRecordedTransferOfAmount(db, {
        transfer: transfer(null),
        siteIds: ['s1'],
        invoiceId: 'i1',
        amount: new Prisma.Decimal('400.00'),
      }),
    ).resolves.toBe(expected);
    expect(findFirst.mock.calls[0][0].where).toMatchObject({
      tenant_id: 't1',
      invoice_id: 'i1',
    });
  });
});

describe('findPaymentsWithRecordedTransfer (AUT-2924)', () => {
  const amount = new Prisma.Decimal('400.00');
  const row = {
    invoice_id: 'i1',
    amount,
    legal_entity_id: 'le1',
    invoice: { invoice_number: 'RE-1', legal_entity_id: 'le1' },
  };
  const payment = (
    id: string,
    reference: string,
    over: { invoiceId?: string; available?: Prisma.Decimal } = {},
  ) => ({
    transfer: { ...transfer(reference), id },
    available: over.available ?? amount,
    invoiceId: over.invoiceId,
  });
  const find = (findMany: Mock, payments: ReturnType<typeof payment>[]) =>
    findPaymentsWithRecordedTransfer({ payment: { findMany } } as never, {
      tenantId: 't1',
      siteIds: ['s1'],
      payments,
    });

  it('finds named and suggested invoices of all payments with one query', async () => {
    const findMany = vi.fn().mockResolvedValue([row]);

    const found = await find(findMany, [
      payment('named', 'Zahlung RE-1'),
      payment('suggested', 'ohne Nummer', { invoiceId: 'i1' }),
      payment('other', 'Zahlung RE-2'),
      // Partly allocated and not suggested for the invoice: cannot take the transfer over.
      payment('partial', 'RE-1', { available: new Prisma.Decimal('100.00') }),
    ]);

    expect([...found]).toEqual(['named', 'suggested']);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 't1',
      site_id: { in: ['s1'] },
      bank_transaction_id: null,
    });
  });

  it('skips the query without a number or a suggestion', async () => {
    const findMany = vi.fn();

    await expect(find(findMany, [payment('a', 'Miete')])).resolves.toEqual(
      new Set(),
    );
    expect(findMany).not.toHaveBeenCalled();
  });
});
