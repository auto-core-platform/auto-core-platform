import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import { loadAccountingExportCandidates } from './accounting-export-candidates.js';
import { groupBookingRows } from './accounting-export-row-grouping.js';
import { withdrawAccountingExport } from './accounting-export-withdraw.js';
import { serializeDatevBuchungsstapel } from './datev-serializer.js';

const DEBTOR = '10000';
const TRADE_IN = '1592';
const STOCK = '3200';

const allocation = {
  profileCode: 'ACP-DATEV-DE-EUR-1',
  profileVersion: 1,
  sourceCategoryKey: 'vehicle_standard',
  sourceCategoryLabel: 'Cars',
  revenueAccount: '8400',
  debtorAccount: DEBTOR,
  taxMode: 'STANDARD',
  taxRate: '19.00',
  taxTreatment: 'automatic',
  buKey: null,
  countryIso: 'DE',
  currency: 'EUR',
};

const line = {
  id: 'car',
  description: 'Car',
  quantity: '1.000',
  unit_price: '10000.00',
  tax_rate: '19.00',
  line_discount_type: null,
  line_discount_value: null,
  net: '10000.00',
  tax: '1900.00',
  gross: '11900.00',
  revenue_group_name: null,
  accounting_allocation: allocation,
};

const documentFacts = {
  schema_version: 2,
  site_id: 'site-1',
  legal_entity_id: 'le-1',
  currency: 'EUR',
  tax_mode: 'STANDARD',
  tax_breakdown: [
    { rate: '19.00', net: '10000.00', tax: '1900.00', gross: '11900.00' },
  ],
  total_net: '10000.00',
  total_tax: '1900.00',
  total_gross: '11900.00',
  customer: { first_name: 'Max', last_name: 'Muster' },
  seller: { name: 'Garage GmbH' },
  snapshot_created_at: '2027-02-10T10:00:00.000Z',
  vehicle: null,
  notes: null,
  items: [line],
};

const at = (day: string) => new Date(`${day}T10:00:00.000Z`);
const inRange = (date: Date | null, range?: { gte: Date; lt: Date }): boolean =>
  !!date && !!range && date >= range.gte && date < range.lt;

type Options = {
  received?: boolean;
  returnDay?: string;
  accounts?: { stock: string; tradeIn?: string };
  debtor?: boolean;
  revaluations?: [oldValue: number, newValue: number][];
  /** The trade-in value the invoice credited. */
  offset?: string;
  loan?: number;
};

/**
 * A sale of 10.02.2027 with a 3,600.00 trade-in, credited in full and taken back with the traded-in car returned.
 * `run` exports a month the way the service does: what a file holds is not written again.
 */
function takenBackSale({
  received = true,
  returnDay = '2027-03-05',
  accounts = { stock: STOCK, tradeIn: TRADE_IN },
  debtor = true,
  revaluations = [],
  offset = '3600.00',
  loan,
}: Options = {}) {
  const profile = { code: 'ACP-DATEV-DE-EUR-1', ...accounts };
  let returned = false;
  const runs: Record<string, any>[] = [];
  const reads: string[] = [];
  const items = [
    { id: 'car', position: 1, accounting_snapshot: debtor ? allocation : null },
  ];
  const customer = {
    company_name: null,
    first_name: 'Max',
    last_name: 'Muster',
  };
  const invoice = {
    id: 'inv-1',
    invoice_number: 'RE-1',
    status: 'PAID',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    date: new Date('2027-02-10'),
    snapshot: {
      ...documentFacts,
      document_kind: 'INVOICE',
      date: '2027-02-10',
      in_kind_offset: { description: 'Trade-in', amount: offset },
      items: [debtor ? line : { ...line, accounting_allocation: null }],
    },
    items,
    customer,
  };
  const creditNote = {
    id: 'cn-1',
    credit_number: 'GS-1',
    status: 'FINALIZED',
    site_id: 'site-1',
    date: new Date(returnDay),
    total_gross: new Prisma.Decimal('11900.00'),
    original_invoice_id: 'inv-1',
    snapshot: {
      ...documentFacts,
      document_kind: 'CREDIT_NOTE',
      date: returnDay,
      original_document: { id: 'inv-1', number: 'RE-1', date: '2027-02-10' },
    },
    original_invoice: { snapshot: invoice.snapshot, down_payment: null },
    items: [],
  };
  const purchase = {
    id: 'vp-1',
    purchase_number: 'VP-1',
    acquisition_kind: 'TRADE_IN',
    purchase_price: new Prisma.Decimal(3600),
    tax_basis: null,
    received_at: received ? at('2027-02-11') : null,
    payable_cancelled_at: null as Date | null,
    export_booked_at: null as Date | null,
    export_reversed_at: null as Date | null,
    site_id: 'site-1',
    vendor_id: null,
    seller_invoice_number: null,
    trade_in_revaluations: [],
    vendor: null,
    customer,
    loan: null,
    trade_in_sales: [{ invoice: { snapshot: invoice.snapshot, payments: [] } }],
  };
  const sale = {
    id: 'sale-1',
    ledger_entries: [{ posting_date: at(returnDay) }],
    trade_in_revaluations: revaluations.map(([oldValue, newValue]) => ({
      old_value: new Prisma.Decimal(oldValue),
      new_value: new Prisma.Decimal(newValue),
    })),
    trade_in_purchase: {
      loan: loan ? { amount: new Prisma.Decimal(loan) } : null,
    },
    invoice,
  };
  const tables: Record<string, (where: any) => unknown[]> = {
    site: () => [{ id: 'site-1' }],
    accountingExport: () => runs,
    invoice: ({ date }) => (inRange(invoice.date, date) ? [invoice] : []),
    creditNote: ({ OR }) =>
      returned && inRange(creditNote.date, OR?.[0].date) ? [creditNote] : [],
    vehiclePurchase: ({ received_at, payable_cancelled_at }) =>
      (
        received_at
          ? inRange(purchase.received_at, received_at) &&
            !purchase.payable_cancelled_at
          : inRange(purchase.payable_cancelled_at, payable_cancelled_at) &&
            purchase.export_booked_at
      )
        ? [purchase]
        : [],
    vehicleSale: ({ ledger_entries }) =>
      returned && inRange(at(returnDay), ledger_entries?.some.posting_date)
        ? [sale]
        : [],
  };
  const prisma = new Proxy(
    {},
    {
      get: (_target, model: string) => ({
        findMany: async (args: {
          where?: unknown;
          select?: { file_bytes?: boolean };
        }) => {
          if (args.select?.file_bytes) reads.push(model);
          return tables[model]?.(args.where ?? {}) ?? [];
        },
      }),
    },
  );

  const load = async (from: string, to: string) =>
    (
      await loadAccountingExportCandidates(
        prisma as never,
        'tenant-1',
        'le-1',
        new Date(from),
        new Date(to),
        allocationRulesForProfile(profile.code, {
          vehiclePurchaseStockAccount: profile.stock,
          vehiclePurchaseSellerAccount: '70000',
          marginScheme: { enabled: false, tradeInAccount: profile.tradeIn },
        }),
      )
    ).filter((candidate) => !candidate.alreadyExported);

  return {
    profile,
    load,
    runs,
    reads,
    takeBack() {
      returned = true;
      if (received) purchase.payable_cancelled_at = at(returnDay);
    },
    async run(from: string, to: string) {
      const candidates = await load(from, to);
      expect(candidates.flatMap(({ blockers }) => blockers)).toEqual([]);
      const rows = candidates.flatMap((candidate) => candidate.rows);
      for (const { kind, id } of candidates) {
        if (kind !== 'VEHICLE_PURCHASE') continue;
        const field = id.endsWith(':reversal')
          ? 'export_reversed_at'
          : 'export_booked_at';
        purchase[field] = new Date(to);
      }
      runs.push({
        date_from: new Date(from),
        date_to: new Date(to),
        createdAt: new Date(to),
        withdrawn_at: null,
        profile_snapshot: null,
        document_manifest: candidates.map(({ id, kind }) => ({ id, kind })),
        file_bytes: serializeDatevBuchungsstapel({
          profile: { accountLength: 4 } as never,
          dateFrom: from,
          dateTo: to,
          createdAt: new Date(to),
          rows: groupBookingRows(rows, null),
        }).bytes,
      });
      return rows;
    },
  };
}

type Rows = Awaited<ReturnType<ReturnType<typeof takenBackSale>['run']>>;

/** The balance of an account over all rows, debit positive. */
function balance(rows: Rows, account: string): string {
  return rows
    .reduce((sum, row) => {
      const debit = row.polarity === 'S' ? row.gross : `-${row.gross}`;
      return sum
        .add(row.debtorAccount === account ? debit : 0)
        .sub(row.revenueAccount === account ? debit : 0);
    }, new Prisma.Decimal(0))
    .toFixed(2);
}

const FEBRUARY = ['2027-02-01', '2027-02-28'] as const;
const MARCH = ['2027-03-01', '2027-03-31'] as const;
const returnRows = (rows: Rows) =>
  rows
    .filter((row) => row.documentKind === 'VEHICLE_TRADE_IN_RETURN')
    .map(
      (row) =>
        `${row.documentDate} ${row.polarity} ${row.gross} ${row.debtorAccount} ${row.revenueAccount}`,
    );

describe('traded-in car returned with the take-back of its sale (AUT-4883)', () => {
  const separate = { stock: STOCK, tradeIn: TRADE_IN };
  const shared = { stock: TRADE_IN, tradeIn: TRADE_IN };

  it.each([
    ['a received car, two accounts', true, separate],
    ['a received car, one account', true, shared],
    ['a car never received, two accounts', false, separate],
    ['a car never received, one account', false, shared],
  ])('ends at 0.00 a month later: %s', async (_name, received, accounts) => {
    const books = takenBackSale({ received, accounts });
    const february = await books.run(...FEBRUARY);
    expect(balance(february, DEBTOR)).toBe('8300.00');
    books.takeBack();
    const march = await books.run(...MARCH);

    expect(returnRows(march)).toEqual([
      `2027-03-05 S 3600.00 ${DEBTOR} ${TRADE_IN}`,
    ]);
    const all = [...february, ...march];
    expect(
      [DEBTOR, TRADE_IN, STOCK].map((account) => balance(all, account)),
    ).toEqual(['0.00', '0.00', '0.00']);
    expect(await books.load(...FEBRUARY)).toEqual([]);
    expect(await books.load(...MARCH)).toEqual([]);
  });

  it.each([
    ['a received car, two accounts', true, separate],
    ['a received car, one account', true, shared],
    ['a car never received, two accounts', false, separate],
    ['a car never received, one account', false, shared],
  ])(
    'ends at 0.00 in the same month: %s',
    async (_name, received, accounts) => {
      const books = takenBackSale({
        received,
        accounts,
        returnDay: '2027-02-20',
      });
      books.takeBack();
      const rows = await books.run(...FEBRUARY);

      expect(returnRows(rows)).toEqual([
        `2027-02-20 S 3600.00 ${DEBTOR} ${TRADE_IN}`,
      ]);
      expect(
        [DEBTOR, TRADE_IN, STOCK].map((account) => balance(rows, account)),
      ).toEqual(['0.00', '0.00', '0.00']);
      expect(await books.load(...FEBRUARY)).toEqual([]);
    },
  );

  it('takes the value back from the account in the delivered file after the setting changed', async () => {
    const books = takenBackSale();
    await books.run(...FEBRUARY);
    books.profile.tradeIn = '1595';
    books.takeBack();

    expect(returnRows(await books.run(...MARCH))).toEqual([
      `2027-03-05 S 3600.00 ${DEBTOR} ${TRADE_IN}`,
    ]);
  });

  it('reads no file again once the return is delivered (AUT-4888)', async () => {
    const books = takenBackSale();
    await books.run(...FEBRUARY);
    books.takeBack();
    await books.run(...MARCH);
    const before = books.reads.length;

    await books.load(...MARCH);

    expect(before).toBeGreaterThan(0);
    expect(books.reads).toHaveLength(before);
  });

  it('names the return when the file holds no trade-in row (AUT-4888)', async () => {
    const books = takenBackSale();
    await books.run(...FEBRUARY);
    books.runs[0].file_bytes = Buffer.from('');
    books.profile.tradeIn = '1595';
    books.takeBack();
    const candidate = (await books.load(...MARCH)).find(
      ({ kind }) => kind === 'VEHICLE_TRADE_IN_RETURN',
    );

    expect(candidate?.onCurrentSettings).toBe(true);
    expect(candidate?.rows[0].revenueAccount).toBe('1595');
  });

  it.each(['ACP-RZL-AT-EUR-1', 'ACP-BMD-AT-EUR-1'])(
    'leaves the return to be booked by hand with %s',
    async (code) => {
      const books = takenBackSale();
      books.profile.code = code;
      books.takeBack();

      const kinds = (await books.load(...MARCH)).map(({ kind }) => kind);

      expect(kinds).not.toContain('VEHICLE_TRADE_IN_RETURN');
    },
  );

  it.each<[string, Options, string]>([
    [
      'less a value agreed anew',
      { revaluations: [[3600, 3000]] },
      `S 3000.00 ${DEBTOR} ${TRADE_IN}`,
    ],
    [
      'only the part a loan left the seller',
      { offset: '1600.00', loan: 2000, revaluations: [[3600, 3000]] },
      `S 1000.00 ${DEBTOR} ${TRADE_IN}`,
    ],
    [
      'the excess of a correction after the loan was removed',
      { offset: '100.00', revaluations: [[3600, 3000]] },
      `S 500.00 ${TRADE_IN} ${DEBTOR}`,
    ],
  ])('takes back %s', async (_name, options, row) => {
    const books = takenBackSale(options);
    books.takeBack();

    expect(returnRows(await books.run(...MARCH))).toEqual([
      `2027-03-05 ${row}`,
    ]);
  });

  it.each<[string, Options, string]>([
    [
      'the trade-in account is missing',
      { accounts: { stock: STOCK } },
      'TRADE_IN_ACCOUNT_MISSING',
    ],
    [
      'the invoice has no customer account',
      { debtor: false },
      'ACCOUNTING_MAPPING_INCOMPLETE',
    ],
  ])(
    'WHEN %s THEN the return is named as blocked',
    async (_name, options, code) => {
      const books = takenBackSale(options);
      books.takeBack();
      const candidate = (await books.load(...MARCH)).find(
        ({ kind }) => kind === 'VEHICLE_TRADE_IN_RETURN',
      );

      expect(candidate).toMatchObject({
        number: 'RE-1',
        linkedId: 'sale-1',
        rows: [],
        blockers: [{ code, documentId: 'sale-1' }],
      });
    },
  );

  it('keeps the run of the invoice in place while a later file holds the return', async () => {
    const run = (id: string, kind: string, documentId: string) => ({
      id,
      legal_entity_id: 'le-1',
      file_name: `${id}.csv`,
      withdrawn_at: null,
      createdAt: at('2027-03-01'),
      document_manifest: [{ id: documentId, kind }],
    });
    const tables: Record<string, unknown> = {
      $queryRaw: async () => [],
      accountingExport: {
        findFirstOrThrow: async () => run('february', 'INVOICE', 'inv-1'),
        findMany: async () => [
          run('march', 'VEHICLE_TRADE_IN_RETURN', 'sale-1'),
        ],
      },
      invoice: {
        findMany: async (args: {
          where: { vehicle_sale_id: { in: string[] } };
        }) =>
          args.where.vehicle_sale_id.in.includes('sale-1')
            ? [{ id: 'inv-1' }]
            : [],
      },
    };
    const tx = new Proxy(tables, {
      get: (target, model: string) =>
        target[model] ?? { findMany: async () => [] },
    });
    const prisma = {
      $transaction: (work: (db: unknown) => unknown) => work(tx),
    };

    await expect(
      withdrawAccountingExport(prisma as never, {} as never, {
        tenantId: 'tenant-1',
        userId: 'user-1',
        exportId: 'february',
        reason: 'NOT_IMPORTED',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'EXPORT_WITHDRAW_LATER_RUN_FIRST',
        params: { filename: 'march.csv' },
      },
    });
  });
});
