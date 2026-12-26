import { jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { NotExportedScope } from './not-exported-scope.js';

const leftOutIds = jest
  .fn<() => Promise<Set<string>>>()
  .mockResolvedValue(new Set());
jest.unstable_mockModule('./not-exported-left-out-payments.js', () => ({
  loadLeftOutPaymentIds: leftOutIds,
}));
const { loadBankCredits } = await import('./not-exported-bank-credits.js');
const { loadBankCreditItems } = await import('./not-exported-bank.loader.js');
const { buildControlSums } = await import('./not-exported-control-sums.js');

const money = (value: string) => new Prisma.Decimal(value);
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

const credit = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  receiving_iban: 'AT1',
  booking_date: day('2026-03-10'),
  amount: money('100'),
  status: 'MATCHED',
  bank_ref: `ref-${id}`,
  reference_text: null,
  remitter_name: 'Max Muster',
  payments: [],
  legacy_filings: [],
  ...extra,
});

const paid = (amount: string, exported: boolean, id = 'p1') => ({
  id,
  invoice_id: 'inv',
  site_id: 's1',
  amount: money(amount),
  export_booked_at: exported ? day('2026-04-01') : null,
});

function scope(
  rows: unknown[],
  options: { source?: string; events?: unknown[] } = {},
): NotExportedScope {
  const findMany = (result: unknown[]) => ({
    findMany: jest.fn<() => Promise<unknown[]>>().mockResolvedValue(result),
  });
  const prisma = {
    bankTransaction: findMany(rows),
    legacyDocument: findMany([]),
    auditLog: findMany(options.events ?? []),
    user: findMany([]),
    legalEntityAccountingProfile: {
      findFirst: jest.fn<() => Promise<unknown>>().mockResolvedValue({
        serializer_params: { customerPaymentSource: options.source },
      }),
    },
  };
  return {
    prisma: prisma as unknown as PrismaService,
    tenantId: 't1',
    legalEntityId: 'e1',
    siteIds: ['s1'],
    dateFrom: day('2026-03-01'),
    dateTo: day('2026-03-31'),
  };
}

describe('bank credits that are not exported', () => {
  it('lists the rest of a partly booked credit, not the booked part', async () => {
    const items = await loadBankCreditItems(
      scope([credit('a', { payments: [paid('60', true)] })]),
    );

    expect(items).toEqual([
      expect.objectContaining({
        id: 'a',
        kind: 'OVERPAYMENT_REST',
        amount: '40.00',
        reference: 'ref-a',
        siteId: 's1',
        href: '/finance/bank-reconciliation?status=MATCHED&q=ref-a',
      }),
    ]);
  });

  it.each(['UNMATCHED', 'MATCHED'])(
    'lists nothing for a %s credit with nothing booked, which stays as difference',
    async (status) => {
      const open = scope([credit('a', { status })]);

      expect(await loadBankCreditItems(open)).toEqual([]);
      expect(buildControlSums(await loadBankCredits(open))).toEqual([
        expect.objectContaining({ received: '100.00', difference: '100.00' }),
      ]);
    },
  );

  it('leaves out a credit that a return debit took back', async () => {
    const returned = scope([credit('a', { status: 'IGNORED' })], {
      events: [
        {
          entity_id: 'a',
          actor_user_id: null,
          actor_email: null,
          occurred_at: day('2026-03-20'),
          after: { returnDebitId: 'debit' },
        },
      ],
    });

    expect(await loadBankCredits(returned)).toEqual([]);
  });

  it('counts a booked payment as exported when the program reads the bank statement', async () => {
    const rows = [credit('a', { payments: [paid('100', false)] })];
    const sums = async (source: string) =>
      buildControlSums(await loadBankCredits(scope(rows, { source })));

    expect(await sums('BANK_STATEMENT')).toEqual([
      expect.objectContaining({ exported: '100.00', difference: '0.00' }),
    ]);
    expect(await sums('ACP')).toEqual([
      expect.objectContaining({ exported: '0.00', difference: '100.00' }),
    ]);
  });

  const ignoredAs = (after: Record<string, unknown>) =>
    scope([credit('a', { status: 'IGNORED' })], {
      events: [
        {
          entity_id: 'a',
          actor_user_id: null,
          actor_email: null,
          occurred_at: day('2026-03-20'),
          after,
        },
      ],
    });

  it('counts money filed as customer credit once: no own item, but in the control total', async () => {
    const filed = ignoredAs({ filedAs: 'CUSTOMER_CREDIT' });

    expect(await loadBankCreditItems(filed)).toEqual([]);
    expect(buildControlSums(await loadBankCredits(filed))).toEqual([
      expect.objectContaining({ notExported: '100.00', difference: '0.00' }),
    ]);
  });

  it('names a supplier bonus as the reason', async () => {
    const [item] = await loadBankCreditItems(
      ignoredAs({ filedAs: 'SUPPLIER_BONUS' }),
    );

    expect(item).toEqual(
      expect.objectContaining({
        kind: 'IGNORED_CREDIT',
        reasonCode: 'SUPPLIER_BONUS',
      }),
    );
  });

  it('counts a payment the export leaves out as not exported', async () => {
    leftOutIds.mockResolvedValueOnce(new Set(['p1']));
    const credits = await loadBankCredits(
      scope([credit('a', { payments: [paid('100', false)] })]),
    );

    expect(buildControlSums(credits)).toEqual([
      expect.objectContaining({
        exported: '0.00',
        notExported: '100.00',
        difference: '0.00',
      }),
    ]);
  });

  it('adds up per month and bank account', async () => {
    const credits = await loadBankCredits(
      scope([
        credit('a', { booking_date: day('2026-04-02') }),
        credit('b', { receiving_iban: 'AT2' }),
        credit('c'),
        credit('d'),
      ]),
    );

    expect(
      buildControlSums(credits).map((row) => [
        row.month,
        row.iban,
        row.received,
      ]),
    ).toEqual([
      ['2026-03', 'AT1', '200.00'],
      ['2026-03', 'AT2', '100.00'],
      ['2026-04', 'AT1', '100.00'],
    ]);
  });
});
