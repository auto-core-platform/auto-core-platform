import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  buildWarrantyContext,
  type WarrantyContextRow,
} from './warranty-context.loader.js';

const db = {
  workshopMedia: { count: () => Promise.resolve(0) },
} as unknown as Prisma.TransactionClient;

interface Work {
  mechanic?: string;
  started?: string[];
}

function claim(
  tasks: Work[],
  checkedIn: string | null,
  orderAdvisor: string | null = null,
): WarrantyContextRow {
  return {
    claim_data: null,
    lines: tasks.map((work, index) => ({
      workshop_task_line_item_id: `line-${index}`,
      workshop_task_line_item: {
        workshop_task: {
          id: `task-${index}`,
          status: 'IN_PROGRESS',
          status_changed_at: new Date('2026-03-01T10:00:00.000Z'),
          mechanic: work.mechanic ? { name: work.mechanic } : null,
          labor_entries: (work.started ?? []).map((at) => ({
            started_at: new Date(at),
          })),
        },
      },
    })),
    tasks: [],
    workshop_order: {
      order_number: 'WO-1',
      odometer: null,
      mechanic: { name: 'Order Mechanic' },
      service_advisor: orderAdvisor ? { name: orderAdvisor } : null,
      check_in: checkedIn ? { completed_at: new Date(checkedIn) } : null,
      vehicle: null,
    },
  } as unknown as WarrantyContextRow;
}

const known = async (row: WarrantyContextRow) =>
  (await buildWarrantyContext(db, 'tenant', row, 'Advisor')).known;

describe('warranty values ACP fills in (AUT-4583)', () => {
  it('starts the repair with the first work on the claim, else with the check-in', async () => {
    const checkedIn = '2026-02-10T08:00:00.000Z';
    const worked = claim(
      [
        { started: ['2026-02-12T08:00:00.000Z'] },
        { started: ['2026-02-11T08:00:00.000Z'] },
      ],
      checkedIn,
    );
    expect((await known(worked)).repairStart).toBe('2026-02-11');
    expect((await known(claim([{}], checkedIn))).repairStart).toBe(
      '2026-02-10',
    );
    expect((await known(claim([{}], null))).repairStart).toBe('');
  });

  it('takes the technician of the order where a task has none', async () => {
    expect((await known(claim([{}], null))).technician).toBe('Order Mechanic');
    expect(
      (await known(claim([{ mechanic: 'Task Mechanic' }, {}], null)))
        .technician,
    ).toBe('Task Mechanic, Order Mechanic');
  });

  it('AUT-4906: takes the service advisor of the order, else the signed-in user', async () => {
    expect((await known(claim([{}], null, 'Eva Berger'))).advisor).toBe(
      'Eva Berger',
    );
    expect((await known(claim([{}], null))).advisor).toBe('Advisor');
  });
});
