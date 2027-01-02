import { describe, expect, it, jest } from '@jest/globals';
import type { Prisma } from '@prisma/client';
import { assertRepairOrderAllowsWorkStart } from './workshop-repair-order.gate.js';
import { executeTaskUpdateTransaction } from './workshop-task.helpers.js';

type Setup = {
  requirement?: string;
  purpose?: string;
  waived?: boolean;
  signed?: boolean;
  approved?: boolean;
  startedTask?: boolean;
  labor?: boolean;
};

function txFor(setup: Setup): Prisma.TransactionClient {
  const first = (found?: boolean) =>
    jest.fn(() => Promise.resolve(found ? { id: 'x' } : null));
  return {
    workshopOrder: {
      findFirst: jest.fn(() =>
        Promise.resolve({
          purpose: setup.purpose ?? 'CUSTOMER_REPAIR',
          repair_order_waived_at: setup.waived ? new Date() : null,
          site: {
            legal_entity: {
              repair_order_requirement: setup.requirement ?? 'REQUIRED',
            },
          },
        }),
      ),
    },
    workshopRepairOrder: { findFirst: first(setup.signed) },
    workshopEstimateVersion: { findFirst: first(setup.approved) },
    workshopTask: { findFirst: first(setup.startedTask) },
    laborEntry: { findFirst: first(setup.labor) },
  } as unknown as Prisma.TransactionClient;
}

const start = (setup: Setup) =>
  assertRepairOrderAllowsWorkStart(txFor(setup), {
    tenantId: 't1',
    orderId: 'o1',
  });

describe('assertRepairOrderAllowsWorkStart (AUT-4909)', () => {
  it('refuses the first start without signature, estimate or reason', async () => {
    await expect(start({})).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSHOP_REPAIR_ORDER_REQUIRED' },
    });
  });

  it.each<[string, Setup]>([
    ['the setting is "remind"', { requirement: 'REMIND' }],
    ['the setting is "off"', { requirement: 'OFF' }],
    ['the order is internal', { purpose: 'STOCK_PREP' }],
    ['a reason is recorded', { waived: true }],
    ['a repair order is signed', { signed: true }],
    ['an estimate is approved', { approved: true }],
    ['a task is already in work', { startedTask: true }],
    ['time was already clocked', { labor: true }],
  ])('allows the start when %s', async (_name, setup) => {
    await expect(start(setup)).resolves.toBeUndefined();
  });
});

describe('office task status change (AUT-4909)', () => {
  it('is refused before anything is written', async () => {
    const tx = txFor({}) as unknown as Record<string, Record<string, unknown>>;
    const updateMany = jest.fn();
    Object.assign(tx, { $queryRaw: jest.fn(() => Promise.resolve([])) });
    tx.workshopTask = {
      // The edited task first, then the gate's look for started work.
      findFirst: jest
        .fn<() => Promise<object | null>>()
        .mockResolvedValueOnce({
          id: 'k1',
          status: 'NOT_STARTED',
          workshop_order: {
            status: 'INTAKE',
            purpose: 'CUSTOMER_REPAIR',
            invoices: [],
          },
        })
        .mockResolvedValue(null),
      updateMany,
    };

    await expect(
      executeTaskUpdateTransaction({
        tx: tx as unknown as Prisma.TransactionClient,
        tenantId: 't1',
        siteId: 's1',
        orderId: 'o1',
        taskId: 'k1',
        dto: { status: 'IN_PROGRESS' },
        applyDerivedStatus: () => Promise.resolve(true),
      }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_REPAIR_ORDER_REQUIRED' },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
