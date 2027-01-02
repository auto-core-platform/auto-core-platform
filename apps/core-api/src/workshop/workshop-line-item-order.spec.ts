import { describe, expect, it, vi } from 'vitest';
import { createNewTaskLineItems } from './workshop-task-line-items.helpers.js';
import { ORDER_FOR_ESTIMATE_SELECT } from './workshop-estimate-order.select.js';
import { buildOrderDetailInclude, ORDER_WITH_RELATIONS } from './workshop-intake-query.helpers.js';
import { WORKSHOP_LINE_ITEM_ORDER } from './workshop-line-item-order.js';

describe('workshop line item capture order (AUT-1934)', () => {
  it('estimate snapshot, order detail (editor) and intake loads use the shared capture order', () => {
    expect(ORDER_FOR_ESTIMATE_SELECT.tasks.select.line_items.orderBy).toBe(
      WORKSHOP_LINE_ITEM_ORDER,
    );
    expect(ORDER_WITH_RELATIONS.tasks.include.line_items.orderBy).toBe(
      WORKSHOP_LINE_ITEM_ORDER,
    );
    expect(
      buildOrderDetailInclude('tenant-1').tasks.include.line_items.orderBy,
    ).toBe(WORKSHOP_LINE_ITEM_ORDER);
  });

  it('stamps strictly increasing createdAt in submitted order', async () => {
    const createMany = vi.fn().mockResolvedValue({ count: 3 });
    const tx = { workshopTaskLineItem: { createMany } };
    const item = (itemNo: string) => ({
      type: 'LABOR' as const,
      itemNo,
      description: itemNo,
      qty: 1,
      unitPrice: 10,
    });
    await createNewTaskLineItems(
      tx as unknown as Parameters<typeof createNewTaskLineItems>[0],
      'tenant',
      'task',
      [item('BRK-003'), item('BP-1026-HEL'), item('BRK-004')],
    );
    const calls = createMany.mock.calls as [
      { data: { item_no: string; createdAt: Date }[] },
    ][];
    const data = calls[0][0].data;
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
