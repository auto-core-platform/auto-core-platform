import { describe, expect, it } from 'vitest';
import {
  searchPurchaseOrders,
  type PurchaseOrderSearchDb,
} from './purchase-order-search.js';

type Call = { table: string; where: Record<string, unknown> };

function fakeDb(rows: Partial<Record<string, unknown[]>>) {
  const calls: Call[] = [];
  const db = Object.fromEntries(
    [
      'purchaseOrder',
      'purchaseOrderItem',
      'purchaseReceipt',
      'partsReservation',
      'vendor',
      'catalogItem',
    ].map((table) => [
      table,
      {
        findMany: (args: { where: Record<string, unknown> }) => {
          calls.push({ table, where: args.where });
          return Promise.resolve(rows[table] ?? []);
        },
      },
    ]),
  ) as unknown as PurchaseOrderSearchDb;
  return { db, calls };
}

const orders = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `po-${i}`,
    order_number: `PO-2026-${i}`,
    site_id: 'site-1',
    vendor_id: 'v-1',
  }));

describe('searchPurchaseOrders (AUT-3296)', () => {
  const scope = { tenantId: 't-1', siteIds: ['site-1'] };

  it('WHEN there are 5,000 orders THEN it still reads six tenant-scoped queries, none per order', async () => {
    const { db, calls } = fakeDb({ purchaseOrder: orders(5_000) });

    const hits = await searchPurchaseOrders(db, scope, 'PO 2026 4999');

    expect(hits.map((hit) => hit.id)).toEqual(['po-4999']);
    expect(calls).toHaveLength(6);
    for (const call of calls) expect(call.where.tenant_id).toBe('t-1');
  });

  it('WHEN delivery notes are read THEN reversed receipts are left out', async () => {
    const { db, calls } = fakeDb({ purchaseOrder: orders(1) });

    await searchPurchaseOrders(db, scope, 'LS-1');

    expect(
      calls.find((call) => call.table === 'purchaseReceipt')?.where,
    ).toMatchObject({ reversed_at: null });
  });

  it.each([
    ['Hella', ['po-0'], false],
    ['Helle', ['po-1'], false],
    ['Hellx', ['po-0', 'po-1'], true],
  ])(
    'WHEN "%s" is searched THEN similar suppliers show only without a literal hit',
    async (query, ids, fuzzy) => {
      const [literal, similar] = orders(2);
      const { db } = fakeDb({
        purchaseOrder: [literal, { ...similar, vendor_id: 'v-2' }],
        vendor: [
          { id: 'v-1', name: 'Hella Licht' },
          { id: 'v-2', name: 'Helle Teile' },
        ],
      });

      const hits = await searchPurchaseOrders(db, scope, query);

      expect(hits.map((hit) => hit.id)).toEqual(ids);
      expect(hits.every((hit) => hit.fuzzy === fuzzy)).toBe(true);
    },
  );

  it.each([
    ['PO-2026-0260', ['po-0']],
    ['PO 2026 0260', ['po-0']],
    ['PO-106', ['po-3']],
  ])(
    'WHEN "%s" is searched THEN only that order number is found',
    async (query, ids) => {
      const numbers = [
        'PO-2026-0260',
        'PO-2026-0261',
        'PO-2026-0002',
        'PO-2026-0106',
      ];
      const { db } = fakeDb({
        purchaseOrder: orders(4).map((order, i) => ({
          ...order,
          order_number: numbers[i],
        })),
        vendor: [{ id: 'v-1', name: 'Hella Licht' }],
      });

      const hits = await searchPurchaseOrders(db, scope, query);

      expect(hits.map((hit) => hit.id)).toEqual(ids);
    },
  );
});
