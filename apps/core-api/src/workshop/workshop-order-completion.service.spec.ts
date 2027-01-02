import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { WorkshopOrderCompletionService } from './workshop-order-completion.service.js';
import { proposeWorkshopOrderCompletionInputSchema } from './workshop-order-completion.schema.js';

describe('proposeWorkshopOrderCompletionInputSchema', () => {
  const ORDER_ID = '00000000-0000-4000-8000-000000000001';

  it('defaults notify_customer to false', () => {
    expect(
      proposeWorkshopOrderCompletionInputSchema.parse({
        workshop_order_id: ORDER_ID,
      }).notify_customer,
    ).toBe(false);
  });

  it('rejects odometer_out (not supported on workshop orders)', () => {
    expect(() =>
      proposeWorkshopOrderCompletionInputSchema.parse({
        workshop_order_id: ORDER_ID,
        odometer_out: 1000,
      }),
    ).toThrow();
  });
});

describe('WorkshopOrderCompletionService', () => {
  const tenantId = 'tenant-1';
  const siteId = 'site-1';
  const orderId = '00000000-0000-4000-8000-000000000010';
  const taskId = '00000000-0000-4000-8000-000000000011';
  const pinnedTaskId = '00000000-0000-4000-8000-000000000012';

  const mockTenantContext = {
    getTenantId: vi.fn().mockResolvedValue(tenantId),
    getAuthenticatedUser: vi.fn().mockReturnValue({
      role: 'ADMIN',
      userId: 'firebase-uid-1',
    }),
  };
  const mockSiteContext = {
    getSiteId: vi.fn().mockResolvedValue(siteId),
  };
  const mockPrisma = {
    site: {
      findFirst: vi.fn().mockResolvedValue({
        id: siteId,
        legal_entity: { name: 'Pilot', is_ready: true },
      }),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }),
    },
    tenantMember: {
      findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }),
    },
    workshopOrder: {
      findFirst: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  function createService() {
    return new WorkshopOrderCompletionService(
      mockPrisma as never,
      mockTenantContext as never,
      mockSiteContext as never,
      { completeStockPrep: vi.fn() } as never,
      { onOrderCompletedInTx: vi.fn() } as never,
      { enqueue: vi.fn() } as never,
      { appendInTx: vi.fn() },
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: orderId,
      status: 'IN_PROGRESS',
      purpose: 'CUSTOMER_REPAIR',
      tasks: [
        { id: taskId, status: 'IN_PROGRESS' },
        { id: pinnedTaskId, status: 'NOT_STARTED' },
      ],
      invoice: null,
    });
  });

  it('rejects a workshop order outside the active site', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue(null);
    const service = createService();
    await expect(
      service.applyCompletion({ workshop_order_id: orderId }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects an explicit task that is already completed', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: orderId,
      status: 'IN_PROGRESS',
      purpose: 'CUSTOMER_REPAIR',
      tasks: [{ id: taskId, status: 'DONE' }],
      invoice: null,
    });
    const service = createService();
    await expect(
      service.applyCompletion({
        workshop_order_id: orderId,
        workshop_task_ids: [taskId],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('enrichInput pins open task ids onto the payload', async () => {
    const service = createService();
    const enriched = await service.enrichInput({
      workshop_order_id: orderId,
    });
    expect(enriched).toMatchObject({
      workshop_order_id: orderId,
      pinned_workshop_task_ids: [taskId, pinnedTaskId],
    });
  });

  it.each([
    ['two open tasks', 'IN_PROGRESS'],
    ['an already finished pinned task', 'DONE'],
  ])(
    'locks only the task rows before its first write with %s (AUT-3188)',
    async (_name, firstStatus) => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        id: orderId,
        status: 'IN_PROGRESS',
        purpose: 'CUSTOMER_REPAIR',
        tasks: [
          { id: taskId, status: firstStatus },
          { id: pinnedTaskId, status: 'NOT_STARTED' },
        ],
        invoices: [],
      });
      const calls: string[] = [];
      const lockRows = vi.fn(
        (
          _sql: TemplateStringsArray,
          ..._values: Array<string | { strings?: string[]; values?: unknown[] }>
        ) => {
          calls.push('lock-tasks');
          return Promise.resolve([]);
        },
      );
      const tx = {
        $queryRaw: lockRows,
        workshopOrder: {
          updateMany: vi.fn(() => {
            calls.push('write-notes');
            return Promise.resolve({ count: 0 });
          }),
        },
      };
      mockPrisma.$transaction.mockImplementationOnce(
        (fn: (client: unknown) => unknown) => fn(tx),
      );

      await expect(
        createService().applyCompletion({
          workshop_order_id: orderId,
          pinned_workshop_task_ids: [taskId, pinnedTaskId],
          notes: 'done',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(calls).toEqual(['lock-tasks', 'write-notes']);
      const [sql, ...values] = lockRows.mock.calls[0];
      // A join on the order would lock its row too and close a cycle with a mechanic completion.
      expect(sql.join(' ')).not.toContain('JOIN');
      expect(JSON.stringify(values)).not.toContain('workshop_orders');
      expect(JSON.stringify(values)).toContain(tenantId);
      expect(JSON.stringify(values)).toContain(taskId);
      expect(JSON.stringify(values)).toContain(pinnedTaskId);
    },
  );
});
