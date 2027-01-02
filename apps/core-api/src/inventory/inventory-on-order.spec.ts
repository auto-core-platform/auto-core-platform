import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { loadOnOrder, withOnOrder } from './inventory-on-order.js';

const dec = (value: number) => new Prisma.Decimal(value);

function makeDb(poLines: unknown[], transferLines: unknown[]) {
  const poFindMany = vi.fn().mockResolvedValue(poLines);
  const trFindMany = vi.fn().mockResolvedValue(transferLines);
  const db = {
    purchaseOrderItem: { findMany: poFindMany },
    stockTransferLine: { findMany: trFindMany },
  };
  return { db: db as never, poFindMany, trFindMany };
}

const poLine = (qty: number, received: number, id = 'po-1') => ({
  catalog_item_id: 'item-1',
  quantity: dec(qty),
  quantity_received: dec(received),
  purchase_order: {
    id,
    order_number: 'PO-2026-0002',
    vendor: { name: 'Mahle' },
  },
});

describe('loadOnOrder', () => {
  it('sums open purchase-order quantity and shipped transfer quantity per article', async () => {
    const { db } = makeDb(
      [poLine(6, 2)],
      [
        {
          catalog_item_id: 'item-1',
          shipped_qty: dec(2),
          received_qty: dec(0),
          returned_qty: dec(0),
          missing_qty: dec(0),
          lost_qty: dec(0),
          returning_qty: dec(0),
          transfer: {
            id: 'tr-1',
            transfer_number: 'TR-2026-0003',
            from_site: { name: 'Wien' },
          },
        },
      ],
    );
    const map = await loadOnOrder(db, 't1', 's1', ['item-1']);

    expect(map.get('item-1')).toEqual({
      quantity_on_order: 6,
      on_order_sources: [
        {
          kind: 'PURCHASE_ORDER',
          id: 'po-1',
          number: 'PO-2026-0002',
          quantity: 4,
          partner_name: 'Mahle',
        },
        {
          kind: 'STOCK_TRANSFER',
          id: 'tr-1',
          number: 'TR-2026-0003',
          quantity: 2,
          partner_name: 'Wien',
        },
      ],
    });
  });

  it.each([
    ['fully on the way back', 0, 0, 2, undefined],
    ['partly on the way back', 0, 0, 1, 1],
    ['partly accepted back', 0, 1, 0, 1],
    ['partly received, rest on the way back', 1, 0, 1, undefined],
  ])(
    'counts only what is still incoming: %s (AUT-3543)',
    async (_case, received, returned, returning, incoming) => {
      const { db } = makeDb(
        [],
        [
          {
            catalog_item_id: 'item-1',
            shipped_qty: dec(2),
            received_qty: dec(received),
            returned_qty: dec(returned),
            returning_qty: dec(returning),
            missing_qty: dec(0),
            lost_qty: dec(0),
            transfer: {
              id: 'tr-1',
              transfer_number: 'TR-2026-0003',
              from_site: { name: 'Wien' },
            },
          },
        ],
      );
      const entry = (await loadOnOrder(db, 't1', 's1', ['item-1'])).get(
        'item-1',
      );

      expect(entry?.quantity_on_order).toBe(incoming);
    },
  );

  it('scopes by tenant and site, only open orders and shipped transfers', async () => {
    const { db, poFindMany, trFindMany } = makeDb([], []);
    await loadOnOrder(db, 't1', 's1', ['item-1']);

    expect(poFindMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 't1',
      purchase_order: {
        tenant_id: 't1',
        site_id: 's1',
        status: { in: ['SENT', 'PARTIAL'] },
      },
    });
    expect(trFindMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 't1',
      to_site_id: 's1',
      transfer: { tenant_id: 't1', to_site_id: 's1', status: 'SHIPPED' },
    });
  });

  it('leaves returned, missing and written-off transfer quantity out (AUT-3542)', async () => {
    const { db } = makeDb(
      [],
      [
        {
          catalog_item_id: 'item-1',
          shipped_qty: dec(10),
          received_qty: dec(1),
          returned_qty: dec(2),
          missing_qty: dec(3),
          lost_qty: dec(1),
          returning_qty: dec(0),
          transfer: {
            id: 'tr-1',
            transfer_number: 'TR-2026-0003',
            from_site: { name: 'Wien' },
          },
        },
      ],
    );
    const entry = (await loadOnOrder(db, 't1', 's1', ['item-1'])).get('item-1');

    expect(entry?.quantity_on_order).toBe(3);
  });

  it('combines several lines of one order for the same article into one source', async () => {
    const { db } = makeDb([poLine(3, 0), poLine(2, 0)], []);
    const entry = (await loadOnOrder(db, 't1', 's1', ['item-1'])).get('item-1');

    expect(entry?.quantity_on_order).toBe(5);
    expect(entry?.on_order_sources).toHaveLength(1);
    expect(entry?.on_order_sources[0].quantity).toBe(5);
  });

  it('ignores fully received lines and skips the query for no ids', async () => {
    const { db, poFindMany } = makeDb([poLine(3, 3)], []);
    expect((await loadOnOrder(db, 't1', 's1', ['item-1'])).size).toBe(0);
    await loadOnOrder(db, 't1', 's1', []);
    expect(poFindMany).toHaveBeenCalledTimes(1);
  });
});

describe('withOnOrder', () => {
  it('defaults to zero when nothing is on order', () => {
    expect(withOnOrder({ id: 'x' }, new Map())).toEqual({
      id: 'x',
      quantity_on_order: 0,
      on_order_sources: [],
    });
  });
});
