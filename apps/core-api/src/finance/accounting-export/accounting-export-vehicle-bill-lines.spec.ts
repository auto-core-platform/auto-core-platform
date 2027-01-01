import { describe, expect, it, jest } from '@jest/globals';
import {
  Prisma,
  PurchaseCostType,
  PurchasePriceChoice,
  PurchaseTaxCode,
  VehiclePurchaseTaxBasis,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  allocationRulesForProfile,
  type AccountingExportAllocationRules,
} from './accounting-export-allocation-rules.js';
import {
  buildPurchaseInvoiceCandidate,
  loadPurchaseInvoiceCandidates,
  type ExportPurchaseInvoice,
} from './accounting-export-purchase-invoices.js';

const D = (value: string) => new Prisma.Decimal(value);
const STOCK = '3200';
const EXPENSE = '3400';
const FREIGHT = '3800';
const rules: AccountingExportAllocationRules = {
  ...allocationRulesForProfile(null, {
    purchaseExpenseAccount: EXPENSE,
    purchaseCostTypeAccounts: { FREIGHT },
  }),
  vehiclePurchaseStockAccount: STOCK,
};

type Line = ExportPurchaseInvoice['lines'][number];

const line = (
  id: string,
  net: string,
  rate: string,
  extra: Partial<Line> = {},
): Line => ({
  id,
  quantity: D('1'),
  unit_price: D(net),
  tax_rate: D(rate),
  tax_code: PurchaseTaxCode.DOMESTIC,
  line_total: D(D(net).mul(D(rate).div(100).plus(1)).toFixed(2)),
  purchase_order_item: null,
  ...extra,
});

const car = (
  id: string,
  price: string,
  taxBasis: VehiclePurchaseTaxBasis = 'VAT_SHOWN',
) => ({
  vehicle_purchase: { id, purchase_price: D(price), tax_basis: taxBasis },
});

const bill = (lines: Line[]): ExportPurchaseInvoice => ({
  id: 'pi-1',
  vendor_invoice_number: 'RE-100',
  invoice_date: new Date('2026-03-10T00:00:00.000Z'),
  total_amount: lines.reduce((sum, row) => sum.plus(row.line_total), D('0')),
  legal_entity_id: 'le-1',
  vendor: { id: 'v-1', name: 'Autohaus', account_number: '70001' },
  lines,
});

const candidateOf = (lines: Line[], profile = rules) =>
  buildPurchaseInvoiceCandidate(
    { invoice: bill(lines), legalEntityId: 'le-1', siteId: 'site-1' },
    profile,
  );

const bookings = (lines: Line[]) =>
  candidateOf(lines).rows.map((row) => [
    row.revenueAccount,
    row.gross,
    row.polarity,
  ]);

describe('cars on supplier bills in the accounting export (AUT-4881)', () => {
  it('books two cars on vehicle stock and the transport on its cost type, together the bill total', () => {
    const lines = [
      line('l-1', '25000.00', '19', car('p-1', '29750.00')),
      line('l-2', '25000.00', '19', car('p-2', '29750.00')),
      line('l-3', '300.00', '19', { cost_type: PurchaseCostType.FREIGHT }),
    ];
    const rows = candidateOf(lines).rows;

    expect(bookings(lines).sort()).toEqual([
      [STOCK, '29750.00', 'H'],
      [STOCK, '29750.00', 'H'],
      [FREIGHT, '357.00', 'H'],
    ]);
    expect(new Set(rows.map((row) => row.debtorAccount))).toEqual(
      new Set(['70001']),
    );
    expect(
      rows.reduce((sum, row) => sum.plus(row.gross), D('0')).toFixed(2),
    ).toBe(bill(lines).total_amount.toFixed(2));
  });

  it('keeps a complained higher price on the expense account, also in the counter-entry', () => {
    const billed = line('l-1', '25100.00', '19', {
      ...car('p-1', '29750.00'),
      price_choice: PurchasePriceChoice.COMPLAINT,
    });
    const reversed = {
      ...billed,
      quantity: billed.quantity.neg(),
      line_total: billed.line_total.neg(),
    };

    expect(bookings([billed]).sort()).toEqual([
      [STOCK, '29750.00', 'H'],
      [EXPENSE, '119.00', 'H'],
    ]);
    expect(bookings([reversed]).sort()).toEqual([
      [STOCK, '29750.00', 'S'],
      [EXPENSE, '119.00', 'S'],
    ]);
  });

  it('keeps the received price in stock while a lower price is complained', () => {
    expect(
      bookings([
        line('l-1', '24500.00', '19', {
          ...car('p-1', '29750.00'),
          price_choice: PurchasePriceChoice.COMPLAINT,
        }),
      ]).sort(),
    ).toEqual([
      [STOCK, '29750.00', 'H'],
      [EXPENSE, '595.00', 'S'],
    ]);
  });

  it('books an accepted higher price in full on vehicle stock', () => {
    expect(
      bookings([
        line('l-1', '25100.00', '19', {
          ...car('p-1', '29750.00'),
          price_choice: PurchasePriceChoice.ACCEPTED,
        }),
      ]),
    ).toEqual([[STOCK, '29869.00', 'H']]);
  });

  it('names the missing vehicle stock account instead of an expense account', () => {
    const lines = [
      line('l-1', '9000.00', '0', car('p-1', '9000.00', 'DEALER_MARGIN')),
    ];
    const profile = { ...rules, vehiclePurchaseStockAccount: undefined };
    expect(
      candidateOf(lines, profile).blockers.map((entry) => entry.code),
    ).toEqual(['VEHICLE_STOCK_ACCOUNT_MISSING']);
  });

  it('leaves the hash of a bill without a car as it was', () => {
    const plain = line('l-1', '100.00', '19');
    const loaded = { ...plain, vehicle_purchase: null, price_choice: null };
    expect(candidateOf([loaded]).snapshotHash).toBe(
      candidateOf([plain]).snapshotHash,
    );
    expect(
      candidateOf([{ ...plain, ...car('p-1', '119.00') }]).snapshotHash,
    ).not.toBe(candidateOf([plain]).snapshotHash);
  });

  describe('number of a received car purchase', () => {
    const load = async (
      invoice: ExportPurchaseInvoice,
      sellerInvoiceNumber = 're-100',
    ) => {
      const findMany = (rows: unknown[]) =>
        jest.fn<() => Promise<unknown[]>>().mockResolvedValue(rows);
      const prisma = {
        purchaseInvoice: { findMany: findMany([invoice]) },
        legalEntity: { findMany: findMany([{ id: 'le-1' }]) },
        vehiclePurchase: {
          findMany: findMany([
            {
              vendor_id: 'v-1',
              seller_invoice_number: sellerInvoiceNumber,
            },
          ]),
        },
      } as unknown as PrismaService;
      const [candidate] = await loadPurchaseInvoiceCandidates(
        prisma,
        't-1',
        'le-1',
        new Date('2026-03-01T00:00:00.000Z'),
        new Date('2026-03-31T00:00:00.000Z'),
        rules,
      );
      return candidate;
    };
    const unlinked = bill([line('l-1', '25000.00', '19')]);

    it('WHEN no line names the car THEN the bill is blocked and nothing is booked as expense', async () => {
      const candidate = await load(unlinked);
      expect(candidate.rows).toEqual([]);
      expect(candidate.blockers).toEqual([
        expect.objectContaining({
          code: 'VEHICLE_PURCHASE_NOT_LINKED',
          documentId: 'pi-1',
          documentNumber: 'RE-100',
        }),
      ]);
    });

    it.each([
      ['the number is another one', unlinked, 'RE-200'],
      [
        'a counter-entry cancels the bill out',
        { ...unlinked, reversals: [{ id: 'pi-2' }] },
        're-100',
      ],
    ])('WHEN %s THEN the bill is exported', async (_what, invoice, number) => {
      const candidate = await load(invoice, number);
      expect(candidate.blockers).toEqual([]);
      expect(candidate.rows).toHaveLength(1);
    });
  });
});
