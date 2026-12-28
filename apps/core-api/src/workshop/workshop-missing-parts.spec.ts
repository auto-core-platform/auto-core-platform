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
    workshop_task: { workshop_order_id: 'o1' },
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
    workshopTaskLineItem: many([pickLine]),
    inventoryStock: many(
      onShelf
        ? [
            {
              catalog_item_id: 'item-1',
              quantity_on_hand: new Prisma.Decimal(onShelf),
              quantity_reserved: new Prisma.Decimal(0),
            },
          ]
        : [],
    ),
  };
}

const missing = async (
  client: ReturnType<typeof db>,
  input: ReturnType<typeof order>,
) => [...(await findMissingPartLineIds(client as never, 't1', 's1', [input]))];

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
    expect(client.workshopTaskLineItem.findMany).not.toHaveBeenCalled();
  });

  it('reads lines and stock once, however many orders there are', async () => {
    const client = db(5);
    const orders = Array.from({ length: 50 }, (_, index) => ({
      ...order([line(index ? `pick-${index}` : 'pick', 'PENDING_PICK')]),
      id: `o${index + 1}`,
    }));
    await findMissingPartLineIds(client as never, 't1', 's1', orders);
    expect(client.workshopTaskLineItem.findMany).toHaveBeenCalledTimes(1);
    expect(client.inventoryStock.findMany).toHaveBeenCalledTimes(1);
  });

  it('gives every order the full free stock, and the lines of one order share it', async () => {
    const client = db(2);
    const pickLine = (id: string, orderId: string) => ({
      id,
      catalog_item_id: 'item-1',
      workshop_task: { workshop_order_id: orderId },
      quantity: new Prisma.Decimal(2),
      parts_reservations: [],
    });
    client.workshopTaskLineItem.findMany.mockResolvedValue([
      pickLine('a', 'o1'),
      pickLine('b', 'o1'),
      pickLine('c', 'o2'),
    ]);
    const result = await findMissingPartLineIds(client as never, 't1', 's1', [
      order([line('a', 'PENDING_PICK'), line('b', 'PENDING_PICK')]),
      { ...order([line('c', 'PENDING_PICK')]), id: 'o2' },
    ]);
    expect([...result]).toEqual(['b']);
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
    expect(client.workshopTaskLineItem.findMany).not.toHaveBeenCalled();
  });
});
