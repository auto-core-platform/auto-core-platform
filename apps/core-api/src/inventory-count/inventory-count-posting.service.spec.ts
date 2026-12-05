import { Prisma } from '@prisma/client';
import { InventoryCountPostingService } from './inventory-count-posting.service.js';

import Decimal = Prisma.Decimal;

describe('InventoryCountPostingService lock order', () => {
  it('locks valuation rows before stock rows, and reads only after both', async () => {
    const calls: string[] = [];
    const record =
      (name: string, result: unknown = []) =>
      () => {
        calls.push(name);
        return Promise.resolve(result);
      };
    const line = {
      id: 'line-1',
      catalog_item_id: 'item-1',
      location_id: 'bin-1',
      catalog_item: { sku: 'SKU-1' },
      location: { code: 'BIN-1' },
      entries: [{ quantity: new Decimal(8), ledger_seq_at_count: 5n }],
    };
    const tx = {
      inventoryCount: {
        updateMany: record('transition', { count: 1 }),
        findFirstOrThrow: record('count', {
          count_number: 'IV-1',
          site_id: 'site-1',
        }),
      },
      inventoryCountLine: { findMany: record('lines', [line]) },
      inventoryStock: {
        findMany: (args: { select?: unknown }) => {
          calls.push(args.select ? 'stock-lock-ids' : 'stock-read');
          return Promise.resolve(
            args.select
              ? [{ id: 'stock-1' }]
              : [
                  {
                    catalog_item_id: 'item-1',
                    location_id: 'bin-1',
                    quantity_on_hand: new Decimal(10),
                    quantity_reserved: new Decimal(0),
                  },
                ],
          );
        },
        updateMany: record('stock-lock', { count: 1 }),
      },
      inventoryTransaction: { findMany: record('moves') },
    };
    const service = new InventoryCountPostingService(
      {
        $transaction: (fn: (client: unknown) => Promise<void>) => fn(tx),
      } as never,
      { recordTransactions: record('ledger') } as never,
      { recordTenantMutation: record('audit') } as never,
      { lockForCostDecision: record('valuation-lock') } as never,
    );

    await service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1');

    const order = (name: string) => calls.indexOf(name);
    expect(order('valuation-lock')).toBeGreaterThan(-1);
    expect(order('valuation-lock')).toBeLessThan(order('stock-lock'));
    expect(order('stock-lock')).toBeLessThan(order('stock-read'));
    expect(order('stock-read')).toBeLessThan(order('moves'));
    expect(order('moves')).toBeLessThan(order('ledger'));
  });
});
