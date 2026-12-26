import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import {
  buildTradeInCorrectionCandidates,
  type ExportTradeInCorrection,
} from './accounting-export-trade-in-corrections.js';

const rules = (
  marginScheme: Partial<AccountingExportAllocationRules['marginScheme']> = {},
) =>
  ({
    vehiclePurchaseStockAccount: '3200',
    marginScheme: {
      switchable: true,
      tradeInAccount: '3980',
      ...marginScheme,
    },
  }) as AccountingExportAllocationRules;

const correction = (
  overrides: Partial<ExportTradeInCorrection> = {},
): ExportTradeInCorrection => ({
  id: 'r1',
  old_value: new Prisma.Decimal(8000),
  new_value: new Prisma.Decimal(6800),
  invoiced: true,
  stock_booked: true,
  applied_at: new Date('2026-03-10T09:00:00.000Z'),
  export_booked_at: null,
  vehicle_sale: {
    id: 's1',
    invoice: {
      invoice_number: 'RE-1',
      items: [{ accounting_snapshot: null }],
    },
  },
  vehicle_purchase: {
    purchase_number: 'VP-1',
    site_id: 'site-1',
    payable_cancelled_at: null,
    export_booked_at: null,
    loan: null,
    customer: { first_name: 'Demo', last_name: 'Buyer', company_name: null },
  },
  ...overrides,
});

const draftStage = { invoiced: false } as const;
const accounts = (rows: ExportTradeInCorrection[], with_ = rules()) =>
  buildTradeInCorrectionCandidates(rows, with_).map((candidate) =>
    candidate.rows.map(
      (row) => `${row.gross} ${row.debtorAccount} ${row.revenueAccount}`,
    ),
  );

describe('trade-in value corrections in the accounting export (AUT-4602)', () => {
  it('takes the difference off the stock account for a car booked in before the invoice', () => {
    expect(accounts([correction(draftStage)])).toEqual([['1200.00 3980 3200']]);
  });

  it.each([
    ['only the seller part that falls', 7000, ['1000.00 1400 3980']],
    ['nothing for a loan above both values', 9000, []],
  ])(
    'AUT-4601: the customer owes again %s with a loan of %s',
    (_what, amount, debtorRows) => {
      const financed = correction({ stock_booked: false });
      financed.vehicle_purchase = {
        ...financed.vehicle_purchase,
        loan: { amount: new Prisma.Decimal(amount) },
      };
      financed.vehicle_sale = {
        id: 's1',
        invoice: {
          invoice_number: 'RE-1',
          items: [
            {
              accounting_snapshot: {
                revenueAccount: '4000',
                debtorAccount: '1400',
                taxMode: 'STANDARD',
                taxRate: '20',
                countryIso: 'AT',
              },
            },
          ],
        },
      };
      expect(accounts([financed]).flat()).toEqual(debtorRows);
    },
  );

  it('writes nothing where the invoice books the stock account itself', () => {
    expect(
      accounts([correction(draftStage)], rules({ tradeInAccount: '3200' })),
    ).toEqual([]);
  });

  it('writes nothing to the stock account for a car cancelled before any export', () => {
    const cancelled = correction(draftStage);
    cancelled.vehicle_purchase = {
      ...cancelled.vehicle_purchase,
      payable_cancelled_at: new Date('2026-03-11T09:00:00.000Z'),
    };
    expect(accounts([cancelled])).toEqual([]);
  });

  it('blocks a correction of an invoice without a frozen debtor account', () => {
    const [candidate] = buildTradeInCorrectionCandidates(
      [correction()],
      rules(),
    );
    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers).toEqual([
      expect.objectContaining({ code: 'ACCOUNTING_MAPPING_INCOMPLETE' }),
    ]);
  });

  it('marks a written correction and leaves profiles without trade-in postings to be booked by hand', () => {
    const written = correction({ ...draftStage, export_booked_at: new Date() });
    expect(
      buildTradeInCorrectionCandidates([written], rules())[0],
    ).toMatchObject({ alreadyExported: true });
    expect(accounts([written], rules({ switchable: false }))).toEqual([]);
  });
});
