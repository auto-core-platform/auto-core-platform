import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  findMissingPartLineIds,
  withMissingPartLineIds,
} from './workshop-missing-parts.js';

const line = (id: string, status: string, type = 'PART') => ({
  id,
  type,
  part_execution_status: status,
});

const order = (
  lines: ReturnType<typeof line>[],
  taskStatus = 'IN_PROGRESS',
  status = 'IN_PROGRESS',
) => ({
  id: 'o1',
  status,
  tasks: [{ status: taskStatus, line_items: lines }],
});

/** `onShelf` is the free stock of the article in the site's bin; `ordered` binds that quantity to a requisition. */
function db(onShelf: number, ordered = 0) {
  const pickLine = {
    id: 'pick',
    catalog_item_id: 'item-1',
    quantity: new Prisma.Decimal(2),
    parts_reservations: ordered
      ? [
          {
            kind: 'REQUISITION',
            status: 'ORDERED',
            quantity: new Prisma.Decimal(ordered),
            quantity_received: new Prisma.Decimal(0),
            quantity_consumed: new Prisma.Decimal(0),
            quantity_returned: new Prisma.Decimal(0),
            quantity_staged: new Prisma.Decimal(0),
            location_id: null,
            purchase_order_item: null,
          },
        ]
      : [],
  };
  const many = (rows: unknown[]) => ({
    findMany: jest.fn<() => Promise<unknown[]>>().mockResolvedValue(rows),
  });
  return {
    workshopOrder: {
      findFirst: jest
        .fn<() => Promise<object>>()
        .mockResolvedValue({ id: 'o1' }),
    },
    workshopTaskLineItem: many([pickLine]),
    inventoryStock: many(
      onShelf
        ? [
            {
              id: 's1',
              location_id: 'bin-1',
              quantity_on_hand: new Prisma.Decimal(onShelf),
              quantity_reserved: new Prisma.Decimal(0),
            },
          ]
        : [],
    ),
    catalogItemDefaultLocation: many([]),
    storageLocation: many([]),
  };
}

const missing = async (
  client: ReturnType<typeof db>,
  input: ReturnType<typeof order>,
) => [
  ...(await findMissingPartLineIds(client as never, 't1', 's1', [input])),
];

describe('findMissingPartLineIds (AUT-4742)', () => {
  it.each([
    ['on the shelf and not picked', 2, 0, []],
    ['not covered by free stock', 1, 0, ['pick']],
    ['on order although stock lies there', 5, 2, ['pick']],
  ])('a part %s', async (_name, onShelf, ordered, expected) => {
    await expect(
      missing(db(onShelf, ordered), order([line('pick', 'PENDING_PICK')])),
    ).resolves.toEqual(expected);
  });

  it('counts a requested part without reading stock', async () => {
    const client = db(5);
    await expect(
      missing(client, order([line('req', 'REQUESTED')])),
    ).resolves.toEqual(['req']);
    expect(client.workshopOrder.findFirst).not.toHaveBeenCalled();
  });

  it('ignores done tasks, staged lines and labour', async () => {
    const client = db(0);
    await expect(
      missing(client, order([line('req', 'REQUESTED')], 'DONE')),
    ).resolves.toEqual([]);
    await expect(
      missing(
        client,
        order([line('a', 'STAGED'), line('b', 'REQUESTED', 'LABOR')]),
      ),
    ).resolves.toEqual([]);
  });

  it('reads no stock for invoiced and cancelled list rows', async () => {
    const client = db(0);
    const rows = await withMissingPartLineIds(client as never, 't1', 's1', [
      order([line('pick', 'PENDING_PICK')], 'IN_PROGRESS', 'INVOICED'),
      order([line('pick', 'PENDING_PICK')], 'IN_PROGRESS', 'CANCELLED'),
    ]);
    expect(rows.map((row) => row.missingPartLineIds.size)).toEqual([0, 0]);
    expect(client.workshopOrder.findFirst).not.toHaveBeenCalled();
  });
});
