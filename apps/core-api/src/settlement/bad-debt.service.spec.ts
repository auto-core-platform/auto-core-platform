import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { BadDebtService } from './bad-debt.service.js';

const dayFromToday = (days: number) =>
  new Date(Date.parse(`${viennaToday()}T00:00:00.000Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

const REQUEST_ID = '5b8f5a5e-6d1f-4b54-8f0b-0a8f1f1f1f1f';

const money = (value: string) => new Prisma.Decimal(value);

function invoice(over: Record<string, unknown> = {}) {
  return {
    id: 'inv-1',
    status: 'ISSUED',
    date_day: new Date(dayFromToday(-90)),
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    legal_entity: { country_iso: 'AT' },
    total_gross: money('1200.00'),
    credit_notes: [],
    payments: [] as unknown[],
    write_offs: [] as unknown[],
    items: [],
    down_payment: null,
    snapshot: {
      schema_version: 2,
      document_kind: 'INVOICE',
      site_id: 'site-1',
      legal_entity_id: 'le-1',
      currency: 'EUR',
      seller: { name: 'Seller' },
      tax_mode: 'STANDARD',
      items: [{ id: 'line', gross: '1200.00' }],
      tax_breakdown: [{ rate: '20.00', gross: '1200.00', tax: '200.00' }],
      total_net: '1000.00',
      total_tax: '200.00',
      total_gross: '1200.00',
      snapshot_created_at: new Date().toISOString(),
    },
    ...over,
  };
}

function build(
  options: {
    found?: ReturnType<typeof invoice> | null;
    closingDay?: string;
    lockDay?: string;
    existing?: Record<string, unknown> | null;
    openPayment?: boolean;
    sentFees?: string[];
  } = {},
) {
  const found = options.found === undefined ? invoice() : options.found;
  const day = (value?: string) => (value ? new Date(value) : null);
  const db = {
    invoice: {
      findFirst: vi.fn().mockResolvedValue(found),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    invoiceWriteOff: {
      findFirst: vi.fn().mockResolvedValue(options.existing ?? null),
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    payment: {
      findFirst: vi
        .fn()
        .mockResolvedValue(options.openPayment ? { id: 'pay-open' } : null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    dunningNoticePosition: {
      // One letter per fee: the position's own 40.00-style fee, no per-letter fee.
      findMany: vi.fn().mockResolvedValue(
        (options.sentFees ?? []).map((fee) => ({
          notice: {
            snapshot: { fee, positions: [{ invoice_id: 'inv-1', fee }] },
          },
        })),
      ),
    },
    legalEntityFinanceSettings: {
      findFirst: vi.fn().mockResolvedValue({
        closing_date: day(options.closingDay),
        lock_date: day(options.lockDay),
      }),
    },
    auditLog: { create: vi.fn() },
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'u1' }) },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'm1' }) },
    siteMembership: { findFirst: vi.fn().mockResolvedValue({ id: 's1' }) },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'site-1', is_active: true }]),
    $executeRaw: vi.fn(),
  };
  const prisma = {
    ...db,
    $transaction: vi.fn((run: (tx: typeof db) => unknown) => run(db)),
  };
  const storage = {
    store: vi.fn().mockResolvedValue({ bucket: 'b', key: 'k' }),
    read: vi.fn(),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  const settlement = { getSettlement: vi.fn().mockResolvedValue({}) };
  const service = new BadDebtService(
    prisma as never,
    {
      getTenantId: vi.fn().mockResolvedValue('t1'),
      getAuthenticatedUser: vi
        .fn()
        .mockReturnValue({ role: 'ACCOUNTING', userId: 'fb1' }),
    } as never,
    { getSiteId: vi.fn().mockResolvedValue('site-1') } as never,
    settlement as never,
    storage as never,
  );
  return { service, db, prisma, storage, settlement };
}

const dto = (over: Record<string, string> = {}) => ({
  requestId: REQUEST_ID,
  reason: 'INSOLVENCY' as const,
  uncollectibleOn: dayFromToday(-40),
  amount: '1200.00',
  ...over,
});

const pdf = { originalname: 'edikt.pdf', buffer: Buffer.from('%PDF-1.4\n') };

const refused = (code: string) => ({ response: { code } });

const created = (db: ReturnType<typeof build>['db']) =>
  db.invoiceWriteOff.create.mock.calls[0][0].data;

describe('BadDebtService (AUT-4237)', () => {
  it('stores loss and VAT separately with the proof, booked on the day of uncollectability', async () => {
    const { service, db } = build({ sentFees: ['40.00'] });
    await service.record('inv-1', dto({ feeAmount: '10.00' }), pdf);

    const row = created(db);
    expect(row).toMatchObject({
      id: REQUEST_ID,
      reason: 'INSOLVENCY',
      booked_on: new Date(dayFromToday(-40)),
      uncollectible_on: new Date(dayFromToday(-40)),
      fee_amount: '10.00',
      evidence_file_name: 'edikt.pdf',
      evidence_mime_type: 'application/pdf',
      evidence_key: 'k',
    });
    expect([row.amount, row.net, row.tax].map(String)).toEqual([
      '1200',
      '1000',
      '200',
    ]);
    expect(db.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('refuses a write-off without evidence and stores nothing', async () => {
    const { service, db, storage } = build();
    await expect(
      service.record('inv-1', dto(), undefined),
    ).rejects.toMatchObject(refused('VEHICLE_DOCUMENT_FILE_REQUIRED'));
    expect(storage.store).not.toHaveBeenCalled();
    expect(db.invoiceWriteOff.create).not.toHaveBeenCalled();
  });

  it.each([
    ['in the future', dayFromToday(1)],
    ['before the invoice date', dayFromToday(-91)],
  ])('refuses a date %s', async (_label, uncollectibleOn) => {
    const { service, db } = build();
    await expect(
      service.record('inv-1', dto({ uncollectibleOn }), pdf),
    ).rejects.toMatchObject(refused('BAD_DEBT_DATE_INVALID'));
    expect(db.invoiceWriteOff.create).not.toHaveBeenCalled();
  });

  it('books today in a closed month and keeps the tax month', async () => {
    const { service, db } = build({ closingDay: dayFromToday(-30) });
    await service.record('inv-1', dto(), pdf);
    expect(created(db)).toMatchObject({
      booked_on: new Date(viennaToday()),
      uncollectible_on: new Date(dayFromToday(-40)),
    });
  });

  it.each([['0'], ['1200.01']])('refuses the amount %s', async (amount) => {
    const { service, db, storage } = build();
    await expect(
      service.record('inv-1', dto({ amount }), pdf),
    ).rejects.toMatchObject(refused('BAD_DEBT_AMOUNT_INVALID'));
    expect(db.invoiceWriteOff.create).not.toHaveBeenCalled();
    expect(storage.remove).toHaveBeenCalledWith({ bucket: 'b', key: 'k' });
  });

  it('limits the amount to what no payment and no pending payment covers', async () => {
    const found = invoice({
      payments: [
        { id: 'p1', status: 'SETTLED', amount: money('300.00') },
        { id: 'p2', status: 'PENDING', amount: money('100.00') },
      ],
    });
    const { service } = build({ found });
    await expect(service.preview('inv-1', {})).resolves.toMatchObject({
      maxAmount: '800.00',
      country: 'AT',
      marginScheme: false,
    });
  });

  it('previews loss, VAT correction and the last closed day', async () => {
    const { service } = build({ closingDay: dayFromToday(-30) });
    await expect(
      service.preview('inv-1', { amount: '600.00' }),
    ).resolves.toMatchObject({
      net: '500.00',
      tax: '100.00',
      closedThrough: dayFromToday(-30),
    });
  });

  it.each([
    ['a down payment invoice', { down_payment: { id: 'dp' } }],
    ['a draft', { status: 'DRAFT' }],
  ])('refuses %s', async (_label, over) => {
    const { service, storage } = build({ found: invoice(over) });
    await expect(service.record('inv-1', dto(), pdf)).rejects.toMatchObject(
      refused('BAD_DEBT_NOT_POSSIBLE'),
    );
    expect(storage.store).not.toHaveBeenCalled();
  });

  it('refuses while a payment is unfinished', async () => {
    const { service, db } = build({ openPayment: true });
    await expect(service.record('inv-1', dto(), pdf)).rejects.toMatchObject(
      refused('BAD_DEBT_PAYMENT_PENDING'),
    );
    expect(db.invoiceWriteOff.create).not.toHaveBeenCalled();
  });

  const recorded = (over: Record<string, unknown> = {}) => ({
    invoice_id: 'inv-1',
    reason: 'INSOLVENCY',
    amount: money('1200.00'),
    uncollectible_on: new Date(dayFromToday(-40)),
    fee_amount: null,
    evidence_size_bytes: pdf.buffer.length,
    ...over,
  });

  it.each([
    ['amount', { amount: money('800.00') }],
    ['reason', { reason: 'OWN_WAIVER' }],
    ['date', { uncollectible_on: new Date(dayFromToday(-39)) }],
    ['fee', { fee_amount: money('10.00') }],
    ['invoice', { invoice_id: 'inv-2' }],
    ['proof file', { evidence_size_bytes: 1 }],
  ])('refuses a request id reused with another %s', async (_label, over) => {
    const { service, storage } = build({ existing: recorded(over) });
    await expect(service.record('inv-1', dto(), pdf)).rejects.toMatchObject(
      refused('BAD_DEBT_REQUEST_MISMATCH'),
    );
    expect(storage.store).not.toHaveBeenCalled();
  });

  it('answers a parallel request on another invoice with a conflict and drops its file', async () => {
    const { service, db, storage } = build();
    db.invoiceWriteOff.create.mockRejectedValue(new Error('unique id'));
    db.invoiceWriteOff.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValue(recorded({ invoice_id: 'inv-2' }));
    await expect(service.record('inv-1', dto(), pdf)).rejects.toMatchObject(
      refused('BAD_DEBT_REQUEST_MISMATCH'),
    );
    expect(storage.remove).toHaveBeenCalledWith(
      expect.objectContaining({ key: expect.any(String) }),
    );
  });

  it('gives up dunning fees only up to what sent letters charged and nothing gave up', async () => {
    const found = invoice({
      write_offs: [
        {
          reason: 'INSOLVENCY',
          amount: money('100.00'),
          fee_amount: money('30.00'),
          tax_lines: [],
        },
      ],
    });
    const { service, db } = build({ found, sentFees: ['40.00', '5.00'] });
    await expect(service.preview('inv-1', {})).resolves.toMatchObject({
      feeMaximum: '15.00',
    });
    await expect(
      service.record(
        'inv-1',
        dto({ amount: '100.00', feeAmount: '15.01' }),
        pdf,
      ),
    ).rejects.toMatchObject(refused('BAD_DEBT_FEE_INVALID'));
    expect(db.invoiceWriteOff.create).not.toHaveBeenCalled();
  });

  describe('fee charged once per letter', () => {
    const letter = (fee: string) => ({
      notice: {
        snapshot: {
          fee,
          positions: [
            { invoice_id: 'inv-1', fee: null },
            { invoice_id: 'inv-2', fee: null },
          ],
        },
      },
    });

    it.each([
      ['nothing given up yet', [], ['5.00', '10.00'], '15.00'],
      [
        'all given up on the other invoice',
        ['15.00'],
        ['5.00', '10.00'],
        '0.00',
      ],
      // One amount counts against one letter, not against each of them.
      [
        'part given up on the other invoice',
        ['5.00'],
        ['5.00', '10.00'],
        '10.00',
      ],
    ])('%s', async (_label, given, fees, feeMaximum) => {
      const { service, db } = build();
      db.dunningNoticePosition.findMany.mockResolvedValue(fees.map(letter));
      db.invoiceWriteOff.findMany.mockResolvedValue(
        given.map((fee) => ({ invoice_id: 'inv-2', fee_amount: money(fee) })),
      );

      await expect(service.preview('inv-1', {})).resolves.toMatchObject({
        feeMaximum,
      });
      expect(db.invoiceWriteOff.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 't1',
            invoice_id: { in: ['inv-2'] },
            reversed_on: null,
            fee_amount: { not: null },
          },
        }),
      );
    });
  });

  it('offers no fee without a sent letter', async () => {
    const { service } = build();
    await expect(service.preview('inv-1', {})).resolves.toMatchObject({
      feeMaximum: '0.00',
    });
  });

  it('records nothing again for a repeated request id', async () => {
    const { service, db, storage, settlement } = build({
      existing: recorded(),
    });
    await service.record('inv-1', dto(), pdf);
    expect(storage.store).not.toHaveBeenCalled();
    expect(db.invoiceWriteOff.create).not.toHaveBeenCalled();
    expect(settlement.getSettlement).toHaveBeenCalledWith('inv-1');
  });

  it('answers not found for an invoice of another site or tenant', async () => {
    const { service } = build({ found: null });
    await expect(service.preview('inv-1', {})).rejects.toMatchObject(
      refused('BAD_DEBT_NOT_FOUND'),
    );
  });
});

describe('BadDebtService.reverse (AUT-4237)', () => {
  const row = {
    id: 'w1',
    createdAt: new Date('2026-12-02T10:00:00Z'),
    amount: money('1200.00'),
    booked_on: new Date(dayFromToday(-40)),
    reversed_on: null,
  };
  const standing = (
    amount: string,
    reason = 'INSOLVENCY',
    createdAt = '2026-12-02T10:00:00Z',
  ) => ({
    reason,
    createdAt: new Date(createdAt),
    amount: money(amount),
    tax_lines: [],
  });

  it('dates the counter entry today and reopens a paid invoice', async () => {
    const found = invoice({
      status: 'PAID',
      write_offs: [standing('1200.00')],
    });
    const { service, db } = build({ found, existing: row });
    // After the update the write-off no longer counts.
    db.invoiceWriteOff.updateMany.mockImplementation(() => {
      found.write_offs = [];
      return Promise.resolve({ count: 1 });
    });

    await service.reverse('inv-1', 'w1', {});

    expect(db.invoiceWriteOff.updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', tenant_id: 't1', reversed_on: null },
      data: { reversed_on: new Date(viennaToday()) },
    });
    expect(db.invoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'ISSUED' } }),
    );
  });

  it('reopens a paid invoice to the status it had before it was settled', async () => {
    const found = invoice({
      status: 'PAID',
      write_offs: [standing('1200.00')],
    });
    const { service, db } = build({ found, existing: row });
    db.payment.findFirst.mockResolvedValue({
      bank_reopen_status: 'FINALIZED',
    });
    db.invoiceWriteOff.updateMany.mockImplementation(() => {
      found.write_offs = [];
      return Promise.resolve({ count: 1 });
    });

    await service.reverse('inv-1', 'w1', {});

    expect(db.invoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'FINALIZED' } }),
    );
  });

  it('refuses while money has come in on it', async () => {
    const found = invoice({
      write_offs: [
        standing('1200.00'),
        standing('-100.00', 'RECOVERY', '2026-12-03T10:00:00Z'),
      ],
    });
    const { service, db } = build({ found, existing: row });
    await expect(service.reverse('inv-1', 'w1', {})).rejects.toMatchObject(
      refused('BAD_DEBT_HAS_RECOVERY'),
    );
    expect(db.invoiceWriteOff.updateMany).not.toHaveBeenCalled();
  });

  const margin = () =>
    invoice({
      snapshot: { ...invoice().snapshot, tax_mode: 'MARGIN_SCHEME' },
      write_offs: [
        standing('600.00'),
        standing('500.00', 'INSOLVENCY', '2026-12-03T10:00:00Z'),
      ],
    });

  it('refuses the earlier of two write-offs on a margin car', async () => {
    const { service, db } = build({ found: margin(), existing: row });
    await expect(service.reverse('inv-1', 'w1', {})).rejects.toMatchObject(
      refused('BAD_DEBT_NEWER_RECOVERY_FIRST'),
    );
    expect(db.invoiceWriteOff.updateMany).not.toHaveBeenCalled();
  });

  it('takes back the later of two write-offs on a margin car', async () => {
    const { service, db } = build({
      found: margin(),
      existing: { ...row, createdAt: new Date('2026-12-03T10:00:00Z') },
    });

    await service.reverse('inv-1', 'w1', {});

    expect(db.invoiceWriteOff.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { reversed_on: new Date(viennaToday()) },
      }),
    );
  });

  it('takes back a write-off made after the money came in', async () => {
    const found = invoice({
      write_offs: [
        standing('-100.00', 'RECOVERY', '2026-12-01T10:00:00Z'),
        standing('1200.00'),
      ],
    });
    const { service, db } = build({ found, existing: row });
    await service.reverse('inv-1', 'w1', {});
    expect(db.invoiceWriteOff.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { reversed_on: expect.any(Date) },
      }),
    );
  });

  it('refuses a second reversal', async () => {
    const { service } = build({
      existing: { ...row, reversed_on: new Date(viennaToday()) },
    });
    await expect(service.reverse('inv-1', 'w1', {})).rejects.toMatchObject(
      refused('BAD_DEBT_ALREADY_REVERSED'),
    );
  });

  it.each([
    ['before the write-off', dayFromToday(-41)],
    ['in the future', dayFromToday(1)],
  ])('refuses a reversal day %s', async (_label, reversalDate) => {
    const found = invoice({ write_offs: [standing('1200.00')] });
    const { service } = build({ found, existing: row });
    await expect(
      service.reverse('inv-1', 'w1', { reversalDate }),
    ).rejects.toMatchObject(refused('REVERSAL_DATE_INVALID'));
  });

  it('books no counter entry into a locked month', async () => {
    const found = invoice({ write_offs: [standing('1200.00')] });
    const { service, db } = build({
      found,
      existing: row,
      lockDay: dayFromToday(-30),
    });
    await expect(
      service.reverse('inv-1', 'w1', { reversalDate: dayFromToday(-35) }),
    ).rejects.toMatchObject(refused('FISCAL_PERIOD_LOCKED'));
    expect(db.invoiceWriteOff.updateMany).not.toHaveBeenCalled();
  });
});
