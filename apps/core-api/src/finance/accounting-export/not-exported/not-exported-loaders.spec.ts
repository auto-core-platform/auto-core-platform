import { Prisma, type StockAdjustmentValueSource } from '@prisma/client';
import { planRevaluations } from '../../../inventory/revalue-unvalued-adjustments.plan.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import {
  loadCustomerPaymentItems,
  loadSupplierPaymentItems,
} from './not-exported-payments.loader.js';
import { loadStockItems } from './not-exported-stock.loader.js';
import type { NotExportedScope } from './not-exported-scope.js';
import {
  loadInternalWorkItems,
  loadVehicleItems,
} from './not-exported-workshop-vehicle.loader.js';

const money = (value: string) => new Prisma.Decimal(value);
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

function scope(prisma: Record<string, unknown>): NotExportedScope {
  return {
    prisma: prisma as unknown as PrismaService,
    tenantId: 't1',
    legalEntityId: 'e1',
    siteIds: ['s1'],
    dateFrom: day('2026-03-01'),
    dateTo: day('2026-03-31'),
  };
}

const findMany = (rows: unknown[]) => ({
  findMany: jest.fn().mockResolvedValue(rows),
});

const movement = (part: Record<string, unknown>) => ({
  type: 'ADJUSTMENT',
  site_id: 's1',
  item_id: 'item',
  quantity: money('-2'),
  cost_basis: null,
  note: null,
  reversal_of_transaction_id: null,
  reversal_of: null,
  reversed_by: [],
  createdAt: day('2026-03-10'),
  item: { sku: 'BRK', name: 'Disc' },
  ...part,
});

describe('not-exported loaders', () => {
  it('lists neither row of a revalued correction, whose valued replacement is an export candidate', async () => {
    const original = movement({ id: 'original' });
    const { planned } = planRevaluations(
      [
        {
          id: 'original',
          item_id: 'item',
          location_id: 'loc',
          site_id: 's1',
          quantity: money('-2'),
          reason: null,
        },
      ],
      new Map([
        [
          'original',
          {
            unitCost: money('20'),
            valueSource: 'AVERAGE_COST' as StockAdjustmentValueSource,
          },
        ],
      ]),
      () => 'group',
    );
    const [counter, replacement] = planned[0].bookings;
    const counterRow = movement({
      id: 'counter',
      quantity: money('2'),
      note: counter.note,
      reversal_of_transaction_id: counter.reversalOfTransactionId,
      reversal_of: original,
      createdAt: day('2026-04-02'),
    });
    const load = (row: unknown) =>
      loadStockItems(scope({ inventoryTransaction: findMany([row]) }));

    // Each row in its own month: the revaluation is usually booked later.
    expect(await load({ ...original, reversed_by: [counterRow] })).toEqual([]);
    expect(await load(counterRow)).toEqual([]);
    // The export takes every ADJUSTMENT that has a cost.
    expect(replacement.type).toBe('ADJUSTMENT');
    expect(replacement.costBasis?.toString()).toBe('20');
  });

  it.each([
    ['same month', '2026-03-20', []],
    ['a later month', '2026-04-20', ['original', 'reversal']],
  ])(
    'treats a plain reversal in the %s accordingly',
    async (_case, reversedOn, listed) => {
      const original = movement({ id: 'original' });
      const reversal = movement({
        id: 'reversal',
        quantity: money('2'),
        reversal_of_transaction_id: 'original',
        reversal_of: original,
        createdAt: day(reversedOn),
      });

      const items = await loadStockItems(
        scope({
          inventoryTransaction: findMany([
            { ...original, reversed_by: [reversal] },
            reversal,
          ]),
        }),
      );

      expect(items.map((row) => row.id)).toEqual(listed);
    },
  );

  it('lists parts issues and goods receipts with their value', async () => {
    const items = await loadStockItems(
      scope({
        inventoryTransaction: findMany([
          movement({ id: 'issue', type: 'SALE_ISSUE', cost_basis: money('5') }),
          movement({
            id: 'receipt',
            type: 'PURCHASE_RECEIPT',
            quantity: money('3'),
            cost_basis: money('5'),
          }),
        ]),
      }),
    );

    expect(items.map((row) => [row.id, row.kind, row.amount])).toEqual([
      ['issue', 'PARTS_ISSUE', '-10.00'],
      ['receipt', 'GOODS_RECEIPT', '15.00'],
    ]);
  });

  it('counts a customer credit offset once and keeps cash out', async () => {
    const payment = (id: string, method: string, amount: string) => ({
      id,
      method,
      amount: money(amount),
      status: 'SETTLED',
      currency: 'EUR',
      createdAt: day('2026-03-10'),
      updatedAt: day('2026-03-10'),
      transfer_date: null,
      external_receipt_date: null,
      bank_transaction: null,
      reversed_at: null,
      bank_reversed_at: null,
      fiscal_receipts: [],
    });
    const rows = [
      payment('bank', 'BANK_TRANSFER', '100'),
      payment('cash', 'CASH', '40'),
      payment('source', 'CREDIT_OFFSET', '-30'),
      payment('target', 'CREDIT_OFFSET', '30'),
    ];
    const detail = (id: string) => ({
      id,
      site_id: 's1',
      invoice: {
        id: 'inv',
        invoice_number: 'RE-1',
        customer: { company_name: null, first_name: 'Ada', last_name: 'L' },
      },
    });
    const paymentFindMany = jest
      .fn()
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce(rows.map((row) => detail(row.id)));

    const items = await loadCustomerPaymentItems(
      scope({
        site: findMany([{ id: 's1' }]),
        payment: { findMany: paymentFindMany },
      }),
    );

    expect(items.map((entry) => [entry.id, entry.kind, entry.amount])).toEqual(
      expect.arrayContaining([
        ['bank', 'CUSTOMER_BANK_PAYMENT', '100.00'],
        ['source', 'CUSTOMER_CREDIT', '-30.00'],
      ]),
    );
    expect(items).toHaveLength(2);
  });

  it('lists a supplier payment with cash discount and its cancellation, only for the own company', async () => {
    const bill = (legalEntityId: string) => ({
      id: `bill-${legalEntityId}`,
      vendor_invoice_number: 'ER-7',
      legal_entity_id: legalEntityId,
      vendor: { name: 'Parts AG' },
      lines: [],
    });
    const payment = (id: string, legalEntityId: string) => ({
      id,
      paid_at: day('2026-03-05'),
      cancelled_at: new Date('2026-03-08T10:00:00.000Z'),
      amount: money('98'),
      discount_amount: money('2'),
      vendor_credit_note: null,
      purchase_invoice: bill(legalEntityId),
    });

    const items = await loadSupplierPaymentItems(
      scope({
        purchaseInvoicePayment: findMany([
          payment('mine', 'e1'),
          payment('theirs', 'e2'),
        ]),
        vehiclePurchasePayment: findMany([]),
        legalEntity: findMany([{ id: 'e1' }, { id: 'e2' }]),
      }),
    );

    expect(
      items.map((entry) => [entry.id, entry.amount, entry.discount]),
    ).toEqual([
      ['mine', '98.00', '2.00'],
      ['mine:reversal', '-98.00', '-2.00'],
    ]);
  });

  it('shows the cost of a sold car, not its price, and skips cars of other companies', async () => {
    const entry = (part: Record<string, unknown>) => ({
      id: 'v1',
      entry_type: 'SALE',
      amount: money('15000'),
      posting_date: new Date('2026-03-20T10:00:00.000Z'),
      reversal_of_id: null,
      vehicle_id: 'car',
      vehicle: { make: 'VW', model: 'Golf', vin: 'VIN1', site_id: 's1' },
      vehicle_sale: {
        site_id: 's1',
        sale_number: 'FV-1',
        cost_basis_snapshot: money('12000'),
      },
      workshop_order: null,
      ...part,
    });

    const items = await loadVehicleItems(
      scope({
        vehicleLedgerEntry: findMany([
          entry({}),
          entry({ id: 'v2', reversal_of_id: 'v1' }),
          entry({
            id: 'v3',
            entry_type: 'WORKSHOP_COST',
            amount: money('250'),
            vehicle_sale: null,
          }),
          entry({
            id: 'v4',
            vehicle_sale: {
              site_id: 'other',
              sale_number: 'FV-2',
              cost_basis_snapshot: null,
            },
          }),
        ]),
      }),
    );

    expect(items.map((row) => [row.id, row.kind, row.amount])).toEqual([
      ['v1', 'VEHICLE_COST_OF_SALE', '12000.00'],
      ['v2', 'VEHICLE_COST_OF_SALE', '-12000.00'],
      ['v3', 'VEHICLE_PREPARATION_COST', '250.00'],
    ]);
  });

  it('lists finished internal work without a value', async () => {
    const items = await loadInternalWorkItems(
      scope({
        workshopTask: findMany([
          {
            id: 'task',
            title: 'Fix lift',
            status_changed_at: new Date('2026-03-02T09:00:00.000Z'),
            workshop_order: { id: 'wo', order_number: 'WA-1', site_id: 's1' },
          },
        ]),
      }),
    );

    expect(items).toEqual([
      expect.objectContaining({
        kind: 'INTERNAL_WORK',
        reference: 'WA-1 Fix lift',
        amount: null,
      }),
    ]);
  });
});
