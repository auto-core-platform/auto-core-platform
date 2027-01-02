import { describe, expect, it, vi } from 'vitest';
import { Prisma, StockAdjustmentValueSource } from '@prisma/client';
import type { LedgerService } from '../inventory/ledger.service.js';
import { InventoryCountCostService } from '../inventory-count/inventory-count-cost.service.js';
import { StockTransferLedgerPostingService } from './stock-transfer-ledger-posting.service.js';

const tenantId = 'tenant-1';
const transfer = { id: 'transfer-1', from_site_id: 'site-a' };
const decimal = (value: string) => new Prisma.Decimal(value);

/** One lost unit per part, each shipped from its own bin. */
const lossesOf = (itemIds: string[]) =>
  itemIds.map((itemId) => ({
    line: {
      id: `line-${itemId}`,
      catalog_item_id: itemId,
      source_location_id: `bin-${itemId}`,
    },
    quantity: 1,
  }));

const rows = (value: unknown) => vi.fn(async () => value);

function setup({ shipped = [] as Array<{ item: string; cost: string }> } = {}) {
  const tx = {
    storageLocation: { findFirst: rows({ id: 'transit' }) },
    site: {
      findFirst: rows({ legal_entity_id: 'entity-1' }),
      findMany: rows([{ id: 'site-a' }]),
    },
    inventoryValuation: {
      findMany: rows([
        { catalog_item_id: 'average', average_unit_cost: decimal('11') },
      ]),
    },
    // First call: shipping movements of the transfer. Second call: latest purchase receipts.
    inventoryTransaction: {
      findMany: vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce(
          shipped.map(({ item, cost }) => ({
            item_id: item,
            location_id: `bin-${item}`,
            cost_basis: decimal(cost),
          })),
        )
        .mockResolvedValueOnce([
          { item_id: 'receipt', cost_basis: decimal('12') },
        ]),
    },
    catalogItem: {
      findMany: rows([{ id: 'catalog', cost_price: decimal('13') }]),
      findFirst: rows({ sku: 'NO-PRICE' }),
    },
    vendorArticle: {
      findMany: rows([{ catalog_item_id: 'vendor', last_cost: decimal('14') }]),
    },
  };
  const recordTransactions = vi.fn<(entries: unknown[]) => Promise<void>>();
  const service = new StockTransferLedgerPostingService(
    { recordTransactions } as unknown as LedgerService,
    new InventoryCountCostService(),
  );
  const write = (itemIds: string[]) =>
    service.writeLossAdjustments(
      tx as unknown as Prisma.TransactionClient,
      tenantId,
      { transfer, note: 'Paket fehlt', losses: lossesOf(itemIds) },
    );
  return { tx, recordTransactions, write };
}

describe('transfer loss valuation (AUT-3542)', () => {
  it('WHEN several parts are written off THEN costs are read once for all of them', async () => {
    const { tx, recordTransactions, write } = setup({
      shipped: [
        { item: 'average', cost: '99' },
        { item: 'shipped', cost: '15' },
      ],
    });

    await write(['average', 'receipt', 'catalog', 'vendor', 'shipped']);

    const [entries] = recordTransactions.mock.calls[0];
    expect(
      (entries as Array<Record<string, unknown>>).map((entry) => [
        entry.itemId,
        Number(entry.costBasis),
        entry.valueSource,
      ]),
    ).toEqual([
      ['average', 11, StockAdjustmentValueSource.AVG],
      ['receipt', 12, StockAdjustmentValueSource.LAST_EK],
      ['catalog', 13, StockAdjustmentValueSource.LAST_EK],
      ['vendor', 14, StockAdjustmentValueSource.LAST_EK],
      ['shipped', 15, StockAdjustmentValueSource.MANUAL],
    ]);
    expect(tx.site.findFirst).toHaveBeenCalledTimes(1);
    expect(tx.site.findMany).toHaveBeenCalledTimes(1);
    expect(tx.inventoryValuation.findMany).toHaveBeenCalledTimes(1);
    expect(tx.inventoryTransaction.findMany).toHaveBeenCalledTimes(2);
    expect(tx.catalogItem.findMany).toHaveBeenCalledTimes(1);
    expect(tx.vendorArticle.findMany).toHaveBeenCalledTimes(1);
    expect(tx.catalogItem.findFirst).not.toHaveBeenCalled();
  });

  it('WHEN a part has no value at all THEN 422 names it and nothing is booked', async () => {
    const { recordTransactions, write } = setup();

    await expect(write(['average', 'unpriced'])).rejects.toMatchObject({
      response: {
        code: 'STOCK_TRANSFER_LOSS_VALUE_MISSING',
        lineId: 'line-unpriced',
        sku: 'NO-PRICE',
      },
    });
    expect(recordTransactions).not.toHaveBeenCalled();
  });
});
