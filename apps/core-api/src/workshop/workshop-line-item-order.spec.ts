import {
  lineItemCreatedAt,
  WORKSHOP_LINE_ITEM_ORDER,
} from './workshop-line-item-order.js';

describe('workshop line item order (AUT-1934)', () => {
  it('orders by capture time first and id only as tiebreak', () => {
    expect(WORKSHOP_LINE_ITEM_ORDER).toEqual([
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
  });

  it('keeps batch submission order despite equal transaction timestamps', () => {
    const base = new Date('2026-01-01T10:00:00.000Z');
    const stamps = [0, 1, 2].map((i) => lineItemCreatedAt(base, i).getTime());
    expect(stamps).toEqual([...stamps].sort((a, b) => a - b));
    expect(new Set(stamps).size).toBe(3);
  });
});

describe('createNewTaskLineItems batch order (AUT-1934)', () => {
  it('stamps strictly increasing createdAt in submitted order', async () => {
    const { createNewTaskLineItems } = await import(
      './workshop-task-line-items.helpers.js'
    );
    const createMany = jest.fn().mockResolvedValue({ count: 3 });
    const tx = { workshopTaskLineItem: { createMany } };
    const item = (itemNo: string) => ({
      type: 'LABOR',
      itemNo,
      description: itemNo,
      qty: 1,
      unitPrice: 10,
    });
    await createNewTaskLineItems(
      tx as never,
      'tenant',
      'task',
      [item('BRK-003'), item('BP-1026-HEL'), item('BRK-004')] as never,
    );
    const data = (
      createMany.mock.calls[0][0] as {
        data: { item_no: string; createdAt: Date }[];
      }
    ).data;
    expect(data.map((r) => r.item_no)).toEqual([
      'BRK-003',
      'BP-1026-HEL',
      'BRK-004',
    ]);
    const stamps = data.map((r) => r.createdAt.getTime());
    expect(stamps[0]).toBeLessThan(stamps[1]);
    expect(stamps[1]).toBeLessThan(stamps[2]);
  });
});
