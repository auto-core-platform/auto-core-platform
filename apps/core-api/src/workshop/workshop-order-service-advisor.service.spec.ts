import { describe, expect, it, vi } from 'vitest';
import { WorkshopOrderPurpose, WorkshopOrderStatus } from '@prisma/client';
import { WorkshopOrderServiceAdvisorService } from './workshop-order-service-advisor.service.js';

const TARGET = 'emp-new';

const order = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  order_number: `WO-${id}`,
  status: WorkshopOrderStatus.IN_PROGRESS as WorkshopOrderStatus,
  purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
  service_advisor_id: 'emp-old' as string | null,
  ...overrides,
});

function build(rows: Array<ReturnType<typeof order>>, activeTarget = true) {
  const locked: unknown[] = [];
  const tx = {
    employee: { count: vi.fn().mockResolvedValue(activeTarget ? 1 : 0) },
    $queryRaw: vi.fn((_sql: TemplateStringsArray, id: string) => {
      locked.push(id);
      return Promise.resolve([{ id }]);
    }),
    workshopOrder: {
      findMany: vi
        .fn()
        .mockResolvedValueOnce(
          rows.map(({ id }) => ({ id })).sort((a, b) => (a.id < b.id ? -1 : 1)),
        )
        .mockResolvedValueOnce(rows),
      updateMany: vi.fn().mockResolvedValue({ count: rows.length }),
    },
  };
  const service = new WorkshopOrderServiceAdvisorService(
    {
      $transaction: vi.fn((work: (client: unknown) => unknown) => work(tx)),
    } as never,
    { getTenantId: vi.fn().mockResolvedValue('tenant-1') } as never,
    { getSiteId: vi.fn().mockResolvedValue('site-1') } as never,
  );
  const assign = (ids: string[], expected: string | null = 'emp-old') =>
    service.assign({
      serviceAdvisorId: TARGET,
      orders: ids.map((id) => ({ id, expectedServiceAdvisorId: expected })),
    });
  return { assign, tx, locked };
}

describe('WorkshopOrderServiceAdvisorService (AUT-4906)', () => {
  it('locks the orders in id order and changes them in one statement', async () => {
    const { assign, tx, locked } = build([order('b'), order('a')]);

    await expect(assign(['b', 'a'])).resolves.toEqual({
      changed: 2,
      unchanged: 0,
      failed: [],
    });

    expect(locked).toEqual(['a', 'b']);
    expect(tx.workshopOrder.findMany.mock.calls[0][0]).toMatchObject({
      where: { tenant_id: 'tenant-1', site_id: 'site-1' },
      orderBy: { id: 'asc' },
    });
    expect(tx.workshopOrder.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        id: { in: ['b', 'a'] },
      },
      data: { service_advisor_id: TARGET },
    });
  });

  it.each([
    [
      { status: WorkshopOrderStatus.INVOICED },
      'WORKSHOP_ORDER_ALREADY_INVOICED',
    ],
    [{ status: WorkshopOrderStatus.CANCELLED }, 'WORKSHOP_ORDER_CANCELLED'],
    [
      {
        status: WorkshopOrderStatus.COMPLETED,
        purpose: WorkshopOrderPurpose.STOCK_PREP,
      },
      'WORKSHOP_STOCK_PREP_COMPLETED',
    ],
    [{ service_advisor_id: 'emp-third' }, 'WORKSHOP_ORDER_FIELD_STALE'],
    [{ service_advisor_id: null }, 'WORKSHOP_ORDER_FIELD_STALE'],
  ])('leaves an order with %j and changes the rest', async (state, code) => {
    const { assign, tx } = build([order('a'), order('b', state)]);

    await expect(assign(['a', 'b'])).resolves.toEqual({
      changed: 1,
      unchanged: 0,
      failed: [{ orderId: 'b', orderNumber: 'WO-b', code }],
    });
    expect(tx.workshopOrder.updateMany.mock.calls[0][0].where.id.in).toEqual([
      'a',
    ]);
  });

  it('names an order of another site without its number', async () => {
    const { assign } = build([order('a')]);

    const result = await assign(['a', 'elsewhere']);

    expect(result.failed).toEqual([
      {
        orderId: 'elsewhere',
        orderNumber: null,
        code: 'WORKSHOP_ORDER_NOT_FOUND',
      },
    ]);
  });

  it('answers a repeated request with unchanged, also for an invoiced order', async () => {
    const { assign, tx } = build([
      order('a', { service_advisor_id: TARGET }),
      order('b', {
        service_advisor_id: TARGET,
        status: WorkshopOrderStatus.INVOICED,
      }),
    ]);

    await expect(assign(['a', 'b'])).resolves.toEqual({
      changed: 0,
      unchanged: 2,
      failed: [],
    });
    expect(tx.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a target who is no active employee before it reads an order', async () => {
    const { assign, tx } = build([order('a')], false);

    await expect(assign(['a'])).rejects.toMatchObject({
      status: 422,
      response: { code: 'WORKSHOP_ORDER_SERVICE_ADVISOR_INVALID' },
    });
    expect(tx.workshopOrder.findMany).not.toHaveBeenCalled();
  });
});
