import { describe, expect, it, vi } from 'vitest';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
} from '@prisma/client';
import { reduceIssuedLineQuantity } from './workshop-part-issued-reduce.js';
import { WorkshopPartLineActionsService } from './workshop-part-line-actions.service.js';

const D = (value: number) => new Prisma.Decimal(value);
const BODY = { quantity: 4, issuedQuantity: 6, returnLocationId: 'bin-1' };

type Order = {
  status: string;
  purpose?: string;
  invoiceRounds?: number[];
};

const slice = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  workshop_task_line_item_id: 'li-1',
  kind: PartsReservationKind.ON_HAND,
  status: PartsReservationStatus.FULFILLED as PartsReservationStatus,
  quantity: D(6),
  quantity_received: D(6),
  quantity_staged: D(0),
  quantity_consumed: D(6),
  quantity_returned: D(0),
  location_id: 'bin-1',
  purchase_order_item_id: null,
  detached_at: null,
  requisition_line: null,
  createdAt: new Date(Date.UTC(2026, 0, 1)),
  workshop_task_line_item: {
    id: 'li-1',
    workshop_task_id: 'task-1',
    item_no: null,
    description: 'Spark plug',
    catalog_item_id: 'cat-1',
    catalog_item: { unit: 'pcs' },
  },
  ...overrides,
});

/** A line of 6 pieces on an order of billing round 1; the slices follow the writes. */
function setup(order: Order, slices = [slice('a')], lineFound = true) {
  const updateLine = vi.fn().mockResolvedValue({ count: 1 });
  const createAudit = vi.fn().mockResolvedValue({});
  const recordTransactions = vi.fn().mockResolvedValue([]);
  const line = {
    id: 'li-1',
    description: 'Spark plug',
    quantity: D(6),
    catalog_item_id: 'cat-1',
    part_execution_status: 'CONSUMED',
    workshop_task: { workshop_order: { purpose: 'CUSTOMER_REPAIR', ...order } },
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    invoice: { findMany: vi.fn().mockResolvedValue([]) },
    invoiceItem: { findFirst: vi.fn().mockResolvedValue(null) },
    storageLocation: { findFirst: vi.fn().mockResolvedValue({ id: 'bin' }) },
    standardFee: { findFirst: vi.fn().mockResolvedValue(null) },
    auditLog: { create: createAudit },
    workshopOrder: {
      findFirst: vi.fn().mockResolvedValue({
        billing_round: 1,
        invoices: (order.invoiceRounds ?? []).map((round) => ({
          billing_round: round,
          fully_credited_at: null,
        })),
      }),
    },
    workshopTask: {
      findMany: vi.fn().mockResolvedValue([{ id: 'task-1' }]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    workshopTaskLineItem: {
      findFirst: vi.fn(({ where }: { where: object }) =>
        Promise.resolve(
          'line_discount_type' in where
            ? { quantity: D(6), line_discount_value: D(30) }
            : lineFound
              ? line
              : null,
        ),
      ),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: updateLine,
    },
    partsReservation: {
      findMany: vi.fn(({ where }: { where: object }) =>
        Promise.resolve(
          slices
            .filter(
              (row) =>
                !('quantity_consumed' in where) || row.quantity_consumed.gt(0),
            )
            .map((row) => ({ ...row })),
        ),
      ),
      updateMany: vi.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: {
            quantity_consumed: Prisma.Decimal;
            quantity_returned: { increment: Prisma.Decimal };
          };
        }) => {
          const row = slices.find(({ id }) => id === where.id)!;
          row.quantity_consumed = data.quantity_consumed;
          row.quantity_returned = row.quantity_returned.add(
            data.quantity_returned.increment,
          );
          return Promise.resolve({ count: 1 });
        },
      ),
    },
    inventoryTransaction: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'row-a',
          seq: 1n,
          createdAt: new Date(Date.UTC(2026, 0, 2)),
          item_id: 'cat-1',
          location_id: 'tote-1',
          parts_reservation_id: 'a',
          quantity: D(-6),
          cost_basis: D(10),
          reference_id: null,
        },
      ]),
    },
  };
  const ledger = { recordTransactions } as never;
  const reduce = (body = BODY) =>
    reduceIssuedLineQuantity(tx as never, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      orderId: 'wo-1',
      taskId: 'task-1',
      lineItemId: 'li-1',
      dto: body,
      ledger,
      valuation: { resolveLastEk: vi.fn() },
      atp: {} as never,
    });
  const service = new WorkshopPartLineActionsService(
    { $transaction: (fn: (client: unknown) => unknown) => fn(tx) } as never,
    {
      getTenantId: () => Promise.resolve('tenant-1'),
      getAuthenticatedUser: () => ({ role: 'SALES' }),
    } as never,
    { getSiteId: () => Promise.resolve('site-1') } as never,
    ledger,
    {} as never,
    {} as never,
  );
  return { tx, reduce, service, updateLine, createAudit, recordTransactions };
}

describe('reduceIssuedLineQuantity (AUT-4827)', () => {
  it('returns 2 of 6 on a finished order and keeps the share of a EUR discount', async () => {
    const { reduce, updateLine, createAudit, tx } = setup({
      status: 'COMPLETED',
    });

    await expect(reduce()).resolves.toEqual({
      id: 'li-1',
      quantity: 4,
      returned: 2,
    });

    expect(updateLine.mock.calls.map(([call]) => call.data)).toEqual([
      { line_discount_value: D(20) },
      { quantity: D(4), part_execution_status: 'CONSUMED' },
    ]);
    expect(tx.workshopTask.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'task-1' },
      data: { line_items_version: { increment: 1 } },
    });
    expect(createAudit.mock.calls.map(([call]) => call.data)).toEqual([
      expect.objectContaining({
        entity_type: 'WorkshopTaskLineItem',
        source: 'workshop-part-reduce-issued',
        before: { quantity: 6 },
        after: { quantity: 4, returned: 2, return_location_id: 'bin-1' },
      }),
      expect.objectContaining({
        entity_type: 'WorkshopOrder',
        source: 'workshop-part-reduce-issued',
        after: { part_quantity: 4, part_returned: 2, line_item_id: 'li-1' },
        changed_fields: ['part_quantity', 'part_returned'],
      }),
    ]);
  });

  it('refuses while other parts of the line are staged', async () => {
    const { reduce, updateLine } = setup({ status: 'IN_PROGRESS' }, [
      slice('a'),
      slice('b', {
        status: PartsReservationStatus.STAGED,
        quantity: D(1),
        quantity_received: D(1),
        quantity_staged: D(1),
        quantity_consumed: D(0),
      }),
    ]);

    await expect(reduce()).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSHOP_LINE_HAS_STAGED_PARTS' },
    });
    expect(updateLine).not.toHaveBeenCalled();
  });

  it.each([
    [
      'another issued quantity than the user saw',
      { ...BODY, issuedQuantity: 5 },
      409,
      'WORKSHOP_PART_ISSUE_CHANGED',
    ],
    [
      'a quantity that is not lower',
      { ...BODY, quantity: 6 },
      409,
      'WORKSHOP_PART_ISSUE_CHANGED',
    ],
    [
      'a fraction of a whole piece',
      { ...BODY, quantity: 4.5 },
      400,
      'STOCK_QUANTITY_NOT_WHOLE',
    ],
  ])('refuses %s and books nothing', async (_label, body, status, code) => {
    const { reduce, recordTransactions } = setup({ status: 'COMPLETED' });

    await expect(reduce(body)).rejects.toMatchObject({
      status,
      response: { code },
    });
    expect(recordTransactions).not.toHaveBeenCalled();
  });
});

describe('refusals when parts are taken back (AUT-4827)', () => {
  const ACTIONS = {
    undo: (service: WorkshopPartLineActionsService) =>
      service.undoIssue('wo-1', 'task-1', 'li-1'),
    returnStaged: (service: WorkshopPartLineActionsService) =>
      service.returnStaged('wo-1', 'task-1', 'li-1', {
        returnLocationId: 'bin-1',
        stillNeeded: false,
      }),
    reduce: (service: WorkshopPartLineActionsService) =>
      service.reduceIssued('wo-1', 'task-1', 'li-1', BODY),
  };
  type Action = keyof typeof ACTIONS;
  const all: Action[] = ['undo', 'returnStaged', 'reduce'];
  const refusals: Array<[string, Order, Action[], number, string]> = [
    [
      'finished',
      { status: 'COMPLETED' },
      ['undo'],
      400,
      'WORKSHOP_PART_UNDO_ORDER_COMPLETED',
    ],
    [
      'finished',
      { status: 'COMPLETED' },
      ['returnStaged'],
      400,
      'WORKSHOP_PART_RETURN_ORDER_COMPLETED',
    ],
    [
      'invoiced',
      { status: 'INVOICED', invoiceRounds: [1] },
      all,
      409,
      'WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED',
    ],
    [
      'closed without an invoice',
      { status: 'INVOICED' },
      all,
      409,
      'WORKSHOP_ORDER_CLOSED_WITHOUT_INVOICE',
    ],
    [
      'closed without an invoice after an invoiced round',
      { status: 'INVOICED', invoiceRounds: [0] },
      all,
      409,
      'WORKSHOP_ORDER_CLOSED_WITHOUT_INVOICE',
    ],
    [
      'cancelled',
      { status: 'CANCELLED' },
      all,
      400,
      'WORKSHOP_ORDER_CANCELLED',
    ],
    [
      'finished stock preparation',
      { status: 'COMPLETED', purpose: 'STOCK_PREP' },
      all,
      400,
      'WORKSHOP_STOCK_PREP_COMPLETED',
    ],
  ];

  it.each(
    refusals.flatMap(([name, order, actions, status, code]) =>
      actions.map((action) => ({ name, order, action, status, code })),
    ),
  )(
    '$action on an order that is $name answers $status $code',
    async ({ order, action, status, code }) => {
      const { service, recordTransactions } = setup(order);

      await expect(ACTIONS[action](service)).rejects.toMatchObject({
        status,
        response: { code },
      });
      expect(recordTransactions).not.toHaveBeenCalled();
    },
  );

  it.each(all)(
    '%s on a missing line answers 404 with a code',
    async (action) => {
      const { service } = setup({ status: 'IN_PROGRESS' }, [], false);

      await expect(ACTIONS[action](service)).rejects.toMatchObject({
        status: 404,
        response: { code: 'TASK_LINE_NOT_FOUND' },
      });
    },
  );
});
