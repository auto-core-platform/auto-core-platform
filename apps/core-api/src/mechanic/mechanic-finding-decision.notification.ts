import {
  NotificationEventType,
  type AgentProposal,
  type Prisma,
} from '@prisma/client';
import type { PushNotifierService } from '../push/push-notifier.service.js';
import { MECHANIC_FINDING_ACTION_TYPE } from './mechanic-finding.constants.js';

function readString(payload: unknown, key: string): string | null {
  const value = (payload as Record<string, unknown> | null)?.[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * AUT-3196: push to the mechanic who sent a finding once the advisor accepted or rejected it. Call inside the
 * decision transaction; returns the new rows, wake them after the commit. The payload carries ids and the decision
 * only, never the finding text, the reason, prices or customer data.
 */
export async function enqueueFindingDecisionPush(
  tx: Prisma.TransactionClient,
  pushNotifier: Pick<PushNotifierService, 'enqueueUserInTx'>,
  proposal: Pick<
    AgentProposal,
    'id' | 'tenant_id' | 'action_type' | 'payload_json'
  >,
  decision: 'APPROVED' | 'DECLINED',
): Promise<string[]> {
  if (proposal.action_type !== MECHANIC_FINDING_ACTION_TYPE) return [];
  const taskId = readString(proposal.payload_json, 'workshop_task_id');
  if (!taskId) return [];
  const task = await tx.workshopTask.findFirst({
    where: { tenant_id: proposal.tenant_id, id: taskId },
    select: {
      mechanic_id: true,
      workshop_order: { select: { id: true, mechanic_id: true } },
    },
  });
  if (!task) return [];
  const mechanicId =
    readString(proposal.payload_json, 'mechanic_employee_id') ??
    task.mechanic_id ??
    task.workshop_order.mechanic_id;
  if (!mechanicId) return [];
  const employee = await tx.employee.findFirst({
    where: {
      tenant_id: proposal.tenant_id,
      id: mechanicId,
      is_active: true,
    },
    select: { user_id: true },
  });
  if (!employee?.user_id) return [];
  return pushNotifier.enqueueUserInTx(tx, {
    tenantId: proposal.tenant_id,
    userId: employee.user_id,
    eventType: NotificationEventType.WORKSHOP_FINDING_DECIDED,
    occurrenceId: proposal.id,
    workshopOrderId: task.workshop_order.id,
    sourceEntityType: 'WorkshopTask',
    sourceEntityId: taskId,
    payload: { decision, taskId },
  });
}
