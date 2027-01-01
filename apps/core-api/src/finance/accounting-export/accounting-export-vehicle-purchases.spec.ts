import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  allocationRulesForProfile,
  DATEV_ALLOCATION_RULES,
} from './accounting-export-allocation-rules.js';
import {
  buildVehicleOffsetCandidate,
  buildVehiclePurchaseCandidate,
  loadVehiclePurchaseCandidates,
  markVehicleBookingsExported,
  type ExportVehicleOffset,
  type ExportVehiclePurchase,
} from './accounting-export-vehicle-purchases.js';
import { RZL_FIBU_EURO_PUBLIC_FIELD_NAMES } from './rzl-format.constants.js';
import { buildRzlFibuImportLines } from './rzl-fibu-import.serializer.js';

const rules = {
  ...DATEV_ALLOCATION_RULES,
  vehiclePurchaseStockAccount: '3200',
  vehiclePurchaseSellerAccount: '70000',
};

const purchase = (
  overrides: Partial<ExportVehiclePurchase> = {},
): ExportVehiclePurchase => ({
  id: 'p1',
  purchase_number: 'VP-1',
  acquisition_kind: 'DIRECT',
  purchase_price: new Prisma.Decimal(1190),
  tax_basis: null,
  received_at: new Date('2026-03-10T09:00:00.000Z'),
  payable_cancelled_at: null,
  export_booked_at: null,
  export_reversed_at: null,
  site_id: 'site-1',
  vendor_id: null,
  seller_invoice_number: null,
  trade_in_revaluations: [],
  vendor: null,
  loan: null,
  trade_in_sales: [],
  customer: {
    first_name: 'Private',
    last_name: 'Seller',
    company_name: null,
  },
  ...overrides,
});

describe('vehicle purchase bookings (AUT-4417)', () => {
  it('debits the vehicle stock account against the private seller', () => {
    const candidate = buildVehiclePurchaseCandidate(purchase(), false, rules);
    expect(candidate.blockers).toEqual([]);
    expect(candidate.partyName).toBe('Private Seller');
    expect(candidate.rows).toEqual([
      expect.objectContaining({
        polarity: 'S',
        gross: '1190.00',
        tax: '0.00',
        debtorAccount: '3200',
        revenueAccount: '70000',
      }),
    ]);
  });

  const withTradeInAccount = (account: string | undefined) => ({
    ...rules,
    marginScheme: { ...rules.marginScheme, tradeInAccount: account },
  });
  const tradeIn = purchase({ acquisition_kind: 'TRADE_IN' });

  const financed = (offset?: string) =>
    purchase({
      acquisition_kind: 'TRADE_IN',
      loan: { amount: new Prisma.Decimal(900) },
      trade_in_sales: offset
        ? [
            {
              invoice: {
                snapshot: { in_kind_offset: { amount: offset } },
                payments: [],
              },
            },
          ]
        : [],
    });

  it.each([
    ['the invoiced offset', financed('290.00'), '900.00'],
    ['the loan before the sale is invoiced', financed(), '900.00'],
    [
      'the frozen offset after the amount changed',
      financed('200.00'),
      '990.00',
    ],
    [
      'the frozen offset when the loan was removed after the invoice',
      { ...financed('290.00'), loan: null },
      '900.00',
    ],
    [
      'the whole price when a loan above it was removed after the invoice',
      {
        ...financed(),
        loan: null,
        trade_in_sales: [
          { invoice: { snapshot: {}, payments: [{ id: 'offset-1' }] } },
        ],
      },
      '1190.00',
    ],
  ])(
    'AUT-4601: with one account for both, books the bank share from %s',
    (_from, row, gross) => {
      const candidate = buildVehiclePurchaseCandidate(
        row,
        false,
        withTradeInAccount('3200'),
      );
      expect(candidate.blockers).toEqual([]);
      expect(candidate.rows).toEqual([
        expect.objectContaining({
          gross,
          debtorAccount: '3200',
          revenueAccount: '70000',
        }),
      ]);
    },
  );

  it('posts a trade-in to the stock account against the trade-in account', () => {
    const candidate = buildVehiclePurchaseCandidate(
      tradeIn,
      false,
      withTradeInAccount('3980'),
    );
    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows).toEqual([
      expect.objectContaining({
        polarity: 'S',
        gross: '1190.00',
        debtorAccount: '3200',
        revenueAccount: '3980',
      }),
    ]);
  });

  it('names the trade-in account while it is missing', () => {
    const candidate = buildVehiclePurchaseCandidate(
      tradeIn,
      false,
      withTradeInAccount(undefined),
    );
    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers.map((blocker) => blocker.code)).toEqual([
      'TRADE_IN_ACCOUNT_MISSING',
    ]);
  });

  const revalued = (
    stock_booked: boolean,
    invoiced: boolean,
  ): ExportVehiclePurchase['trade_in_revaluations'] => [
    {
      old_value: new Prisma.Decimal(8000),
      new_value: new Prisma.Decimal(6800),
      stock_booked,
      invoiced,
    },
  ];
  const revaluedTradeIn = (
    loan: number | null,
    offset: string | null,
    revaluations: ExportVehiclePurchase['trade_in_revaluations'],
  ) =>
    purchase({
      acquisition_kind: 'TRADE_IN',
      purchase_price: new Prisma.Decimal(6800),
      loan: loan ? { amount: new Prisma.Decimal(loan) } : null,
      trade_in_revaluations: revaluations,
      trade_in_sales: [
        {
          invoice: {
            snapshot: offset ? { in_kind_offset: { amount: offset } } : {},
            payments: [],
          },
        },
      ],
    });

  it.each([
    [
      'nothing without a loan, revalued as a draft',
      null,
      '6800.00',
      revalued(true, false),
      [],
    ],
    [
      'the loan, revalued as a draft',
      5000,
      '1800.00',
      revalued(true, false),
      ['5000.00'],
    ],
    [
      'the loan, revalued before the receipt',
      5000,
      '3000.00',
      revalued(false, true),
      ['5000.00'],
    ],
    [
      'the invoiced value, revalued in stock',
      9000,
      null,
      revalued(true, true),
      ['8000.00'],
    ],
    [
      'the new value, a higher loan revalued before the receipt',
      9000,
      null,
      revalued(false, true),
      ['6800.00'],
    ],
  ])(
    'AUT-4601: with one account for both, books %s',
    async (_what, loan, offset, revaluations, gross) => {
      const row = revaluedTradeIn(loan, offset, revaluations);
      const prisma = {
        site: { findMany: async () => [{ id: 'site-1' }] },
        vehiclePurchase: {
          findMany: async (args: {
            where: Prisma.VehiclePurchaseWhereInput;
          }) => (args.where.received_at ? [row] : []),
        },
        vehiclePurchasePayment: { findMany: async () => [] },
        vehicleTradeInRevaluation: { findMany: async () => [] },
        vehicleLedgerEntry: { findMany: async () => [] },
        vehicleSale: { findMany: async () => [] },
      } as unknown as Parameters<typeof loadVehiclePurchaseCandidates>[0];

      const candidates = await loadVehiclePurchaseCandidates(
        prisma,
        't1',
        'entity-1',
        new Date('2026-03-01'),
        new Date('2026-03-31'),
        withTradeInAccount('3200'),
      );

      expect(
        candidates.flatMap((candidate) => candidate.rows.map((r) => r.gross)),
      ).toEqual(gross);
    },
  );

  const taxedFinanced = (tax_basis: 'VAT_SHOWN' | 'EU_TAX_FREE') => ({
    ...revaluedTradeIn(5000, '3000.00', []),
    purchase_price: new Prisma.Decimal(8000),
    tax_basis,
    payable_cancelled_at: new Date('2026-03-20T09:00:00.000Z'),
  });
  const bankRows = (candidate: { rows: { lineId?: string }[] }) =>
    candidate.rows.filter((row) => row.lineId === 'p1:bank');

  it.each(['VAT_SHOWN', 'EU_TAX_FREE'] as const)(
    'AUT-4601: with one account for both, adds the bank share to a %s trade-in and takes it back',
    (tax_basis) => {
      const row = taxedFinanced(tax_basis);
      const profile = withTradeInAccount('3200');
      const booked = buildVehiclePurchaseCandidate(row, false, profile);
      const reversed = buildVehiclePurchaseCandidate(row, true, profile);

      expect(booked.blockers).toEqual([]);
      expect(booked.rows).toHaveLength(2);
      expect(bankRows(booked)).toEqual([
        expect.objectContaining({
          polarity: 'S',
          gross: '5000.00',
          debtorAccount: '3200',
          revenueAccount: '70000',
        }),
      ]);
      expect(bankRows(reversed)).toEqual([
        expect.objectContaining({ polarity: 'H', gross: '5000.00' }),
      ]);
      expect(
        buildVehiclePurchaseCandidate(row, false, {
          ...profile,
          vehiclePurchaseSellerAccount: undefined,
        }).blockers,
      ).toEqual([
        expect.objectContaining({ code: 'VEHICLE_SELLER_ACCOUNT_MISSING' }),
      ]);
    },
  );

  it.each([
    ['its own trade-in account', withTradeInAccount('3980'), 1],
    ['one account for both', withTradeInAccount('3200'), 0],
    [
      'a profile without trade-in sales',
      {
        ...rules,
        marginScheme: { ...rules.marginScheme, switchable: false },
      },
      0,
    ],
  ])('books a received trade-in with %s', async (_name, profile, count) => {
    const prisma = {
      site: { findMany: async () => [{ id: 'site-1' }] },
      vehiclePurchase: {
        findMany: async (args: { where: Prisma.VehiclePurchaseWhereInput }) =>
          args.where.received_at ? [tradeIn] : [],
      },
      vehiclePurchasePayment: { findMany: async () => [] },
      vehicleTradeInRevaluation: { findMany: async () => [] },
      vehicleLedgerEntry: { findMany: async () => [] },
      vehicleSale: { findMany: async () => [] },
    } as unknown as Parameters<typeof loadVehiclePurchaseCandidates>[0];

    const candidates = await loadVehiclePurchaseCandidates(
      prisma,
      't1',
      'entity-1',
      new Date('2026-03-01'),
      new Date('2026-03-31'),
      profile,
    );

    expect(candidates).toHaveLength(count);
  });

  it("uses the vendor's own creditor account", () => {
    const candidate = buildVehiclePurchaseCandidate(
      purchase({
        vendor: { id: 'v1', name: 'Dealer', account_number: '70999' },
      }),
      false,
      rules,
    );
    expect(candidate.rows[0].revenueAccount).toBe('70999');
  });

  it('writes nothing and names each missing account', () => {
    const candidate = buildVehiclePurchaseCandidate(
      purchase(),
      false,
      DATEV_ALLOCATION_RULES,
    );
    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers.map((blocker) => blocker.code)).toEqual([
      'VEHICLE_STOCK_ACCOUNT_MISSING',
      'VEHICLE_SELLER_ACCOUNT_MISSING',
    ]);
  });

  it('books shown VAT like an incoming bill', () => {
    const candidate = buildVehiclePurchaseCandidate(
      purchase({ tax_basis: 'VAT_SHOWN' }),
      false,
      { ...rules, supportsPurchaseInvoices: true },
    );
    expect(candidate.kind).toBe('VEHICLE_PURCHASE');
    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows).toEqual([
      expect.objectContaining({
        documentKind: 'PURCHASE_INVOICE',
        polarity: 'H',
        gross: '1190.00',
        tax: '190.00',
        buKey: '9',
        debtorAccount: '70000',
        revenueAccount: '3200',
      }),
    ]);
  });

  it.each([
    ['the purchase', false, 'H'],
    ['its reversal', true, 'S'],
  ])(
    'writes %s with shown VAT to RZL as an incoming bill with Steuercode',
    (_, isReversal, polarity) => {
      const candidate = buildVehiclePurchaseCandidate(
        purchase({
          tax_basis: 'VAT_SHOWN',
          purchase_price: new Prisma.Decimal(1200),
          payable_cancelled_at: isReversal ? new Date() : null,
        }),
        isReversal,
        {
          ...allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
            rzl: { steuercodes: { vat20: '20' } },
          }),
          vehiclePurchaseStockAccount: '3200',
          vehiclePurchaseSellerAccount: '70000',
        },
      );
      expect(candidate.blockers).toEqual([]);
      const [fields] = buildRzlFibuImportLines([candidate.rows[0]], {
        vat20: '20',
        vat13: null,
        vat10: null,
      });
      const booking = Object.fromEntries(
        RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.map((column, index) => [
          column,
          fields[index],
        ]),
      );
      expect(booking).toMatchObject({
        Belegkreis: 'ER',
        'OP-Nummer': '1',
        'USt-Schluessel': '20',
        'USt-Code': '1',
        Sollbetrag: polarity === 'S' ? '1200,00' : '0,00',
        Habenbetrag: polarity === 'H' ? '1200,00' : '0,00',
        Kontonummer: '70000',
        Gegenkonto: '3200',
      });
    },
  );

  it('reverses a cancelled purchase with a counter booking on the cancel day', () => {
    const candidate = buildVehiclePurchaseCandidate(
      purchase({
        payable_cancelled_at: new Date('2026-04-02T09:00:00.000Z'),
        export_booked_at: new Date(),
      }),
      true,
      rules,
    );
    expect(candidate.id).not.toBe('p1');
    expect(candidate.date).toBe('2026-04-02');
    expect(candidate.rows[0].polarity).toBe('H');
    expect(candidate.grossTotal).toBe('1190.00');
  });

  const offset = (debtorSnapshot: unknown): ExportVehicleOffset =>
    ({
      id: 'o1',
      amount: new Prisma.Decimal(300),
      paid_at: new Date('2026-03-11T00:00:00.000Z'),
      cancelled_at: null,
      export_booked_at: null,
      export_reversed_at: null,
      vehicle_purchase: purchase(),
      invoice_payment: {
        invoice: {
          invoice_number: 'RE-1',
          items: [{ accounting_snapshot: debtorSnapshot }],
        },
      },
    }) as ExportVehicleOffset;

  it('blocks an offset whose invoice has no frozen debtor account', () => {
    const candidate = buildVehicleOffsetCandidate(offset(null), false, rules);
    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers.map((blocker) => blocker.code)).toContain(
      'ACCOUNTING_MAPPING_INCOMPLETE',
    );
  });

  it('clears the seller against the debtor account of the offset invoice', () => {
    const candidate = buildVehicleOffsetCandidate(
      offset({
        revenueAccount: '8400',
        debtorAccount: '10001',
        taxMode: 'STANDARD',
        taxRate: '19.00',
        countryIso: 'DE',
      }),
      false,
      rules,
    );
    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows).toEqual([
      expect.objectContaining({
        polarity: 'S',
        gross: '300.00',
        debtorAccount: '70000',
        revenueAccount: '10001',
      }),
    ]);
  });

  it('claims what it wrote and reports a booking another run claimed first', async () => {
    const candidate = buildVehiclePurchaseCandidate(purchase(), false, rules);
    const claims: unknown[] = [];
    const tx = (count: number) =>
      ({
        vehiclePurchase: {
          updateMany: async (args: unknown) => {
            claims.push(args);
            return { count };
          },
        },
      }) as unknown as Prisma.TransactionClient;
    const at = new Date();
    await expect(
      markVehicleBookingsExported(tx(1), 't1', [candidate], at),
    ).resolves.toBe(true);
    await expect(
      markVehicleBookingsExported(tx(0), 't1', [candidate], at),
    ).resolves.toBe(false);
    expect(claims[0]).toEqual({
      where: { tenant_id: 't1', id: { in: ['p1'] }, export_booked_at: null },
      data: { export_booked_at: at },
    });
  });
});
