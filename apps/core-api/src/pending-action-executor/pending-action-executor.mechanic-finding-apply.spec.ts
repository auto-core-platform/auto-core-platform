import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PendingActionExecutorService } from './pending-action-executor.service.js';

describe('PendingActionExecutorService workshop_order.mechanic_finding apply', () => {
  const mockMechanicFindingPropose = {
    applyAcknowledgment: vi.fn().mockResolvedValue({
      workshop_order_id: 'order-1',
      workshop_task_id: 'task-1',
      entityId: 'task-1',
    }),
    buildExecutionContext: vi.fn(),
  };
  const mockWorkshopTasks = {
    createTask: vi.fn().mockResolvedValue({ id: 'task-new' }),
  };

  let service: PendingActionExecutorService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PendingActionExecutorService(
      {} as never,
      { getTenantId: vi.fn() } as never,
      { getSiteId: vi.fn().mockResolvedValue('site-1') } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      mockMechanicFindingPropose as never,
      {} as never,
      mockWorkshopTasks as never,
    );
  });

  it('routes approval through MechanicFindingProposeService.applyAcknowledgment', async () => {
    const executor = service.resolve('workshop_order.mechanic_finding');
    const payload = {
      workshop_order_id: 'order-1',
      workshop_task_id: 'task-1',
    };
    const context = { site_id: 'site-1' };

    await executor.execute(payload, context);

    expect(mockMechanicFindingPropose.applyAcknowledgment).toHaveBeenCalledWith(
      payload,
      context,
    );
    expect(mockWorkshopTasks.createTask).not.toHaveBeenCalled();
  });

  describe('with create_finding_task (AUT-4825)', () => {
    const orderId = '44444444-4444-4444-8444-444444444444';
    const taskId = '55555555-5555-4555-8555-555555555555';
    const context = { site_id: 'site-1', create_finding_task: true };
    const longText = `Bremsschlauch porös ${'x'.repeat(300)}`;

    it.each([
      [
        'puts a text of several lines on one line',
        '  Bremsschlauch\n\tvorne  links\r\nporös ',
        'Bremsschlauch vorne links porös',
      ],
      ['never cuts a long text', longText, longText],
    ])('%s as the title of a new task', async (_name, text, title) => {
      const payload = {
        workshop_order_id: orderId,
        workshop_task_id: taskId,
        finding: { text, media: [], line_items_version: 0 },
      };

      const result = await service
        .resolve('workshop_order.mechanic_finding')
        .execute(payload, context);

      expect(mockWorkshopTasks.createTask).toHaveBeenCalledWith(
        orderId,
        { title },
        { fromFinding: { sourceTaskId: taskId } },
      );
      expect(
        mockMechanicFindingPropose.applyAcknowledgment,
      ).toHaveBeenCalledWith(payload, context, { ignoreLineVersion: true });
      expect(result).toMatchObject({
        entityId: 'task-new',
        created_task_id: 'task-new',
        workshop_task_id: 'task-1',
      });
    });
  });
});
