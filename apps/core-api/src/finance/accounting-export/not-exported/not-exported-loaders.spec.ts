import { describe, expect, it, vi } from 'vitest';
import { Prisma, type StockAdjustmentValueSource } from '@prisma/client';
import { planRevaluations } from '../../../inventory/revalue-unvalued-adjustments.plan.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import { loadSupplierPaymentItems } from './not-exported-payments.loader.js';
import { loadStockItems } from './not-exported-stock.loader.js';
import type { NotExportedScope } from './not-exported-scope.js';
import { loadInternalWorkItems } from './not-exported-internal-work.loader.js';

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
  findMany: vi.fn().mockResolvedValue(rows),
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

  it('lists a counter return before billing with its sign, without a value when the cost is unknown (AUT-4534)', async () => {
    const returned = (id: string, cost: Prisma.Decimal | null) =>
      movement({
        id,
        type: 'SALE_ISSUE',
        quantity: money('1'),
        cost_basis: cost,
      });
    const items = await loadStockItems(
      scope({
        inventoryTransaction: findMany([
          returned('valued', money('5')),
          returned('unvalued', null),
        ]),
      }),
    );

    expect(items.map((row) => [row.id, row.kind, row.amount])).toEqual([
      ['valued', 'PARTS_ISSUE', '5.00'],
      ['unvalued', 'PARTS_ISSUE', null],
    ]);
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
