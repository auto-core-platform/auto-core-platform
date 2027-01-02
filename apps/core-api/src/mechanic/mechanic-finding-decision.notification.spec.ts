import { describe, expect, it, vi } from 'vitest';
import { enqueueFindingDecisionPush } from './mechanic-finding-decision.notification.js';
import { MECHANIC_FINDING_ACTION_TYPE } from './mechanic-finding.constants.js';

const proposal = {
  id: 'proposal-1',
  tenant_id: 'tenant-1',
  action_type: MECHANIC_FINDING_ACTION_TYPE,
  payload_json: {
    workshop_task_id: 'task-1',
    mechanic_employee_id: 'mechanic-1',
    finding: { text: 'Discs worn' },
  },
};

function setup(userId: string | null = 'user-1') {
  const tx = {
    workshopTask: {
      findFirst: vi.fn().mockResolvedValue({
        mechanic_id: null,
        workshop_order: { id: 'order-1', mechanic_id: null },
      }),
    },
    employee: { findFirst: vi.fn().mockResolvedValue({ user_id: userId }) },
  };
  const push = { enqueueUserInTx: vi.fn().mockResolvedValue(['row-1']) };
  return { tx, push };
}

describe('enqueueFindingDecisionPush', () => {
  it('writes one push for the sender, tenant-scoped and without finding text', async () => {
    const { tx, push } = setup();

    await expect(
      enqueueFindingDecisionPush(tx as never, push, proposal, 'DECLINED'),
    ).resolves.toEqual(['row-1']);

    expect(tx.employee.findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'mechanic-1', is_active: true },
      select: { user_id: true },
    });
    expect(push.enqueueUserInTx).toHaveBeenCalledWith(tx, {
      tenantId: 'tenant-1',
      userId: 'user-1',
      eventType: 'WORKSHOP_FINDING_DECIDED',
      occurrenceId: 'proposal-1',
      workshopOrderId: 'order-1',
      sourceEntityType: 'WorkshopTask',
      sourceEntityId: 'task-1',
      payload: { decision: 'DECLINED', taskId: 'task-1' },
    });
  });

  it('writes nothing for another action type or a mechanic without a login', async () => {
    const other = setup();
    await enqueueFindingDecisionPush(
      other.tx as never,
      other.push,
      { ...proposal, action_type: 'workshop_order.add_line' },
      'APPROVED',
    );
    const noLogin = setup(null);
    await enqueueFindingDecisionPush(
      noLogin.tx as never,
      noLogin.push,
      proposal,
      'APPROVED',
    );

    expect(other.push.enqueueUserInTx).not.toHaveBeenCalled();
    expect(noLogin.push.enqueueUserInTx).not.toHaveBeenCalled();
  });
});
