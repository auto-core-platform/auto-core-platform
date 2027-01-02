import { describe, expect, it, vi } from 'vitest';
import { CostBearer, Prisma } from '@prisma/client';
import type { ExtraWorkState } from './workshop-estimate-extra-work.js';
import {
  findIssuedBlockers,
  moveIssuedExtraLines,
} from './workshop-extra-work-issued.js';

/** AUT-4050: an issued extra part stays on its cost bearer once it is billed. */
describe('issued extra parts and billed lines', () => {
  const line = {
    id: 'l-1',
    type: 'PART',
    item_no: 'P-1',
    description: 'Brake pad',
    quantity: new Prisma.Decimal(1),
    unit_price: new Prisma.Decimal(100),
  };
  // Nothing is on the approved estimate, so the line is extra work.
  const state = {
    order: {
      tasks: [{ id: 'task-1', cost_bearer: 'CUSTOMER', line_items: [line] }],
    },
    snapshot: { lines: [] },
    currentLines: [],
  } as unknown as ExtraWorkState;

  function scope(billedLineIds: string[], invoices: unknown[]) {
    const update = vi.fn<() => Promise<{ count: number }>>();
    update.mockResolvedValue({ count: 1 });
    const findTask = vi.fn<() => Promise<unknown>>();
    findTask
      .mockResolvedValueOnce({ line_items_version: 1 })
      .mockResolvedValueOnce({ cost_bearer: 'CUSTOMER', line_items: [line] })
      .mockResolvedValueOnce({
        cost_bearer: 'CUSTOMER',
        line_items: [{ ...line, cost_bearer: CostBearer.GOODWILL }],
      });
    const tx = {
      partsReservation: {
        findMany: () =>
          Promise.resolve([
            {
              workshop_task_line_item_id: 'l-1',
              quantity_consumed: new Prisma.Decimal(1),
            },
          ]),
      },
      invoiceItem: {
        findMany: () =>
          Promise.resolve(
            billedLineIds.map((id) => ({ workshop_task_line_item_id: id })),
          ),
      },
      invoice: { findMany: () => Promise.resolve(invoices) },
      workshopTask: {
        findFirst: findTask,
        updateMany: () => Promise.resolve({ count: 1 }),
      },
      workshopTaskLineItem: { updateMany: update },
    } as unknown as Prisma.TransactionClient;
    return { scope: { tx, tenantId: 't-1', siteId: 's-1' }, update };
  }

  it('does not offer to move a billed line and leaves it unchanged', async () => {
    const { scope: billed, update } = scope(['l-1'], []);

    await expect(findIssuedBlockers(billed, state)).resolves.toEqual([
      expect.objectContaining({ line_id: 'l-1', movable: false }),
    ]);
    await expect(
      moveIssuedExtraLines(billed, state, CostBearer.INTERNAL),
    ).resolves.toEqual([]);
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses to move a line onto a cost bearer that is already invoiced', async () => {
    const { scope: goodwillBilled } = scope(
      [],
      [{ cost_bearer: 'GOODWILL', items: [] }],
    );

    await expect(
      moveIssuedExtraLines(goodwillBilled, state, CostBearer.GOODWILL),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_COST_BEARER_BILLED' },
    });
  });
});
